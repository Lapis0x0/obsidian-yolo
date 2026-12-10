import type {
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@agentclientprotocol/sdk'

import {
  type EditReviewSnapshotApp,
  MAX_SNAPSHOT_CONTENT_CHARS,
} from '../../../database/edit-review/editReviewSnapshotStore'
import type { ChatMessage, ChatToolMessage } from '../../../types/chat'
import {
  type ToolCallResponse,
  ToolCallResponseStatus,
} from '../../../types/tool-call.types'
import { readNativeCurrentText } from '../../tools/native/current-text'
import { resolveNativePathWithin } from '../../tools/native/paths'
import { RUNTIME_CAPABILITIES } from '../capabilities'
import { recordCliEditReviewSnapshot } from '../edit-review'
import type {
  CliApprovalResponse,
  CliPermissionProfileUpdate,
  CliQuestionResponse,
  CliRewriteTurnInput,
  CliRuntime,
  CliRuntimeConfiguration,
  CliRuntimeConfigurationUpdate,
  CliRuntimeEvent,
  CliRuntimeEventListener,
  CliRuntimeId,
  CliRuntimeModel,
  CliRuntimeReadyInput,
  CliRuntimeSkill,
  CliSessionHydration,
  CliSessionRef,
  CliTurnInput,
} from '../types'

import type { AcpAgentProfile } from './agent-profile'
import { AcpHost, type AcpHostOptions, type AcpHostResolver } from './host'
import {
  AcpSessionAggregator,
  type AcpSessionSelectors,
  type AcpToolCallState,
  EMPTY_ACP_SESSION_SELECTORS,
  acpToolMessageId,
  buildCancelledApprovalOutcome,
  buildPendingApprovalMessages,
  extractAcpSessionSelectors,
  isAcpDiskSettlementPending,
  isAcpImagePromptBlock,
  mapAcpTurnUsage,
  mapAcpUsageUpdate,
  mergeAcpConfigOptions,
  resolveAcpWholeFileDiff,
  resolveApprovalOptionId,
  toAcpPromptBlocks,
  upsertAcpMessage,
} from './mapping'

export type AcpCliRuntimeOptions = Readonly<{
  /** Only used by the own-host fallback below (tests, or no shared pool). */
  command?: string
  args?: string[]
  cwd: string
  env?: Record<string, string>
  clientName?: string
  resolveHost?: AcpHostResolver
  createProcess?: AcpHostOptions['createProcess']
  /**
   * The connected agent's plug-in point, supplied by its factory. Everything
   * agent-specific this runtime consumes comes from here — the manual
   * compaction command and the permission-profile-to-session-mode mapping —
   * so adding an agent affordance does not mean threading another loose
   * field through every ACP factory. Absent in tests that exercise only the
   * agent-agnostic paths.
   */
  profile?: AcpAgentProfile
  /**
   * Optional recovery for when resuming a stored session fails to load
   * (e.g. the process/place it lived in is no longer reachable).
   * `AcpCliRuntime` has no notion of what `resolveHost` here represents (a
   * Hermes profile, etc) — it only knows that when `loadSession` throws, it
   * can ask this for a different host and start a fresh session there
   * instead of failing outright. Supplied by the owning factory (e.g.
   * `hermes/factory.ts`, which points it at the default-profile host).
   */
  sessionRecovery?: Readonly<{ resolveHost: AcpHostResolver }>
  /**
   * Paired with `resolveHost`/`sessionRecovery.resolveHost` for pooled
   * hosts: called once during `dispose()` to release every reference this
   * runtime instance acquired, so a shared pool (e.g. Hermes's per-profile
   * `AcpHostPool`) can reclaim hosts once nothing still binds them. No-op
   * when hosts are not pooled (`resolveHost` absent).
   */
  releaseHost?: () => void
  /**
   * Where edit review snapshots are stored. A file change the runtime could
   * settle against disk is recorded there, so the edit summary panel can open
   * it in the review overlay. Absent in tests that do not exercise that.
   */
  app?: EditReviewSnapshotApp
}>

type PendingApproval = {
  options: readonly PermissionOption[]
  resolve: (response: RequestPermissionResponse) => void
}

/**
 * Generic ACP-backed `CliRuntime`. Agent-agnostic: it never checks
 * `runtimeId` against a specific agent, never imports a `hermes/*` module,
 * and gets everything agent-specific (binary discovery, launch args) through
 * the `resolveHost`/`createProcess` options its factory supplies.
 */
export class AcpCliRuntime implements CliRuntime {
  private readonly listeners = new Set<CliRuntimeEventListener>()
  private readonly aggregator: AcpSessionAggregator
  private readonly pendingApprovals = new Map<string, PendingApproval>()
  /**
   * Every tool card this live turn has put on screen, by message id, as it
   * currently stands — including the `Running` an approval card becomes when
   * `respondApproval` answers it. Read when the turn ends; see
   * `settleRunningToolCards`.
   */
  private readonly turnToolCards = new Map<string, ChatToolMessage>()
  /** Completed file-change calls whose files are being read, by toolCallId. */
  private readonly diskSettlements = new Map<string, Promise<void>>()

  private host: AcpHost | null = null
  private ownsHost = false
  private detachFatal: (() => void) | null = null
  private unregisterSession: (() => void) | null = null
  private activeSessionRef: CliSessionRef | null = null
  private permissionProfile: CliPermissionProfileUpdate | null = null
  private selectors: AcpSessionSelectors = EMPTY_ACP_SESSION_SELECTORS
  /** The bound session's skills, as the agent last advertised them. */
  private skills: CliRuntimeSkill[] = []
  private turnInFlight = false
  private cancelRequested = false
  private disposed = false

  constructor(
    readonly runtimeId: CliRuntimeId,
    private readonly options: AcpCliRuntimeOptions,
  ) {
    this.aggregator = new AcpSessionAggregator('live', options.cwd)
  }

  /**
   * Read-only peek used to populate the transcript before the session is
   * bound live. ACP has no separate "read without resuming" method — loading
   * a session is what streams its history — so this uses a scoped listener
   * instead of the live one, and `ensureReady` still (re)loads the session
   * itself before the first turn. Loading history twice on the one occasion
   * a stored conversation is reopened is the accepted cost of never silently
   * skipping the load a fresh host generation needs.
   *
   * `ref` is always a session to resume (there is no "start fresh" call
   * here), so resolving/readying the host is inside the same recovery net as
   * `loadSession` below: the most common trigger for recovery is a deleted
   * Hermes profile, and `hermes -p <deleted> acp` exits *before* the ACP
   * handshake completes — i.e. `getHost()` itself throws, not `loadSession`.
   * A recovery failure still propagates as-is; only `sessionRecovery` being
   * absent (a runtime with no fallback) rethrows the original error.
   */
  async openSession(ref: CliSessionRef): Promise<CliSessionHydration> {
    if (ref.runtimeId !== this.runtimeId) {
      throw new Error(`Cannot open a non-${this.runtimeId} session.`)
    }
    let host: AcpHost
    try {
      host = await this.getHost()
    } catch (error) {
      if (!this.options.sessionRecovery) throw error
      return this.recoverSession(ref)
    }
    if (!host.capabilities?.loadSession) {
      // Agent can't replay history; ensureReady will start a fresh session.
      return { ref, messages: [], compactionBoundaries: [] }
    }

    const aggregator = new AcpSessionAggregator('replay', this.options.cwd)
    const messages: ChatMessage[] = []
    const unregister = host.registerSession(ref.nativeSessionId, {
      onUpdate: (update) => {
        for (const message of aggregator.apply(update, this.runtimeId)) {
          upsertAcpMessage(messages, message)
        }
      },
      onRequestPermission: async () => buildCancelledApprovalOutcome(),
    })
    try {
      const response = await host.call((connection) =>
        connection.loadSession({
          sessionId: ref.nativeSessionId,
          cwd: this.options.cwd,
          mcpServers: [],
        }),
      )
      this.captureSessionState(response)
    } catch (error) {
      unregister()
      if (!this.options.sessionRecovery) throw error
      return this.recoverSession(ref)
    }
    unregister()
    return { ref, messages, compactionBoundaries: [] }
  }

  async ensureReady(input: CliRuntimeReadyInput): Promise<void> {
    const previousHost = this.host
    let host: AcpHost
    try {
      host = await this.getHost()
    } catch (error) {
      // A brand-new session (no `sessionRef`) has nothing to recover into —
      // only a resume in progress falls back to `sessionRecovery`. Same
      // trigger as `openSession`'s doc comment: the host can fail before an
      // ACP session is even in play (e.g. a deleted Hermes profile's process
      // exiting pre-handshake).
      if (!input.sessionRef || !this.options.sessionRecovery) throw error
      await this.bindRecoveredSession(input.sessionRef)
      return
    }
    if (
      this.activeSessionRef &&
      input.sessionRef?.nativeSessionId ===
        this.activeSessionRef.nativeSessionId &&
      previousHost === host
    ) {
      return
    }

    if (!input.sessionRef) {
      const response = await host.call((connection) =>
        connection.newSession({ cwd: this.options.cwd, mcpServers: [] }),
      )
      this.captureSessionState(response)
      this.bindSession(host, {
        runtimeId: this.runtimeId,
        nativeSessionId: response.sessionId,
      })
      await this.applySessionMode()
      return
    }

    if (input.sessionRef.runtimeId !== this.runtimeId) {
      throw new Error(`Cannot resume a non-${this.runtimeId} session.`)
    }
    if (host.capabilities?.loadSession) {
      try {
        const response = await host.call((connection) =>
          connection.loadSession({
            sessionId: input.sessionRef!.nativeSessionId,
            cwd: this.options.cwd,
            mcpServers: [],
          }),
        )
        this.captureSessionState(response)
      } catch (error) {
        if (!this.options.sessionRecovery) throw error
        await this.bindRecoveredSession(input.sessionRef)
        return
      }
    }
    this.bindSession(host, input.sessionRef)
    await this.applySessionMode()
  }

  /** Advertised by the agent after the session binds, and again whenever its
   * skills change — each time with a `skills_changed` event. */
  async listSkills(): Promise<CliRuntimeSkill[]> {
    return [...this.skills]
  }

  async getConfiguration(
    cachedModels?: readonly CliRuntimeModel[],
  ): Promise<CliRuntimeConfiguration> {
    const { model, thoughtLevel } = this.selectors
    const models: CliRuntimeModel[] = model
      ? model.options.map((option) => ({
          id: option.id,
          label: option.label ?? option.id,
          ...(option.description ? { description: option.description } : {}),
          reasoningEfforts: [],
        }))
      : [...(cachedModels ?? [])]
    const modelId = model?.currentValue ?? null
    if (!thoughtLevel) {
      return { models, modelId, reasoningEffort: null }
    }
    // The product hangs reasoning levels off each model, while ACP scopes the
    // `thought_level` option to the *session*. The agent already narrows the
    // option to what the session's current model supports and re-sends the
    // whole set whenever the model changes, so publishing the one live list
    // on every model keeps the picker correct without inventing a per-model
    // breakdown the protocol never reports.
    const reasoningEfforts = thoughtLevel.options.map((option) => ({
      id: option.id,
      ...(option.description ? { description: option.description } : {}),
    }))
    return {
      models: models.map((entry) => ({
        ...entry,
        reasoningEfforts: [...reasoningEfforts],
      })),
      modelId,
      reasoningEffort: thoughtLevel.currentValue,
    }
  }

  async updateConfiguration(
    update: CliRuntimeConfigurationUpdate,
  ): Promise<CliRuntimeConfiguration> {
    // A `null` modelId means "keep the agent's own selection" — the protocol
    // has no way to unset a model.
    if (update.modelId) {
      await this.applySelector('model', update.modelId)
    }
    if (update.reasoningEffort !== undefined) {
      // The product's `auto` level means "let the agent decide", which each
      // agent spells with its own value id — hence the profile-declared
      // `autoThoughtLevelValueId`.
      const level = update.reasoningEffort
      const requested =
        level === null || level === 'auto'
          ? this.options.profile?.autoThoughtLevelValueId
          : level
      if (requested) await this.applySelector('thoughtLevel', requested)
    }
    return this.getConfiguration()
  }

  /**
   * Records what a `session/new` or `session/load` response says about the
   * session we are about to bind.
   *
   * Mode and reasoning level are re-read per session and never carried over:
   * an ACP mode belongs to *one* session, so keeping the previous session's
   * would make the runtime think the new one was already on the right policy
   * and skip setting it; and the agent narrows the levels it offers to the
   * session's current model, so an old list may offer levels this one
   * rejects. The model list is kept when a response omits it, which is all
   * an agent that only reports models on `session/new` gives us.
   */
  private captureSessionState(response: unknown): void {
    const next = extractAcpSessionSelectors(response)
    const previousModel = this.selectors.model
    this.selectors = {
      ...next,
      model: next.model
        ? {
            ...next.model,
            currentValue:
              next.model.currentValue ?? previousModel?.currentValue ?? null,
          }
        : previousModel,
    }
  }

  /**
   * Hot-update of the product's Agent/Plan + YOLO profile. The profile is
   * kept whether or not a session is bound yet (`ensureReady` can run after
   * the toggle) and is applied to the agent on every binding, so switching
   * conversations cannot leave the agent on the previous session's policy.
   */
  async updatePermissionProfile(
    update: CliPermissionProfileUpdate,
  ): Promise<void> {
    this.permissionProfile = { ...update }
    await this.applySessionMode()
  }

  /** Requests the agent's session mode matching the current permission profile. */
  private async applySessionMode(): Promise<void> {
    const profile = this.permissionProfile
    if (!profile) return
    const modeId = this.options.profile?.resolveSessionModeId?.(profile)
    if (modeId) await this.applySelector('mode', modeId)
  }

  /**
   * Writes one selector on the bound session, through the API the agent
   * declared it on: `session/set_config_option` for a config option, else
   * the legacy `session/set_model` / `session/set_mode`.
   *
   * Silently does nothing when there is no bound session, when the agent
   * offers no such selector, or when the value is not among the ones it
   * advertised: these ids are agent-defined free text, and asking for one
   * the agent never offered would only earn a protocol error for a picker
   * the user just clicked.
   *
   * A config option reply carries the agent's full, refreshed option set
   * (changing one option may change the others — a new model offers
   * different levels), so the reply is what updates local state rather than
   * the value that was requested.
   */
  private async applySelector(
    key: keyof AcpSessionSelectors,
    value: string,
  ): Promise<void> {
    const selector = this.selectors[key]
    const sessionId = this.activeSessionRef?.nativeSessionId
    if (!selector || !sessionId) return
    if (!selector.valueIds.has(value) || value === selector.currentValue) return
    const host = await this.getHost()
    const { configId } = selector
    if (configId) {
      const response = await host.call((connection) =>
        connection.request('session/set_config_option', {
          sessionId,
          configId,
          value,
        }),
      )
      const configOptions = (response as { configOptions?: unknown } | null)
        ?.configOptions
      if (Array.isArray(configOptions)) {
        this.selectors = mergeAcpConfigOptions(this.selectors, configOptions)
        return
      }
    } else if (key === 'mode') {
      await host.call((connection) =>
        connection.setSessionMode({ sessionId, modeId: value }),
      )
    } else if (key === 'model') {
      await host.call((connection) =>
        connection.request('session/set_model', { sessionId, modelId: value }),
      )
    } else {
      return
    }
    this.selectors = {
      ...this.selectors,
      [key]: { ...selector, currentValue: value },
    }
  }

  async sendTurn(input: CliTurnInput): Promise<void> {
    if (!this.activeSessionRef) {
      throw new Error(`${this.runtimeId} runtime is not ready.`)
    }
    if (
      input.sessionRef &&
      input.sessionRef.nativeSessionId !== this.activeSessionRef.nativeSessionId
    ) {
      throw new Error(
        `${this.runtimeId} session must be resumed with ensureReady before sending.`,
      )
    }
    const host = await this.getHost()
    const prompt = toAcpPromptBlocks(input.content)
    // Runtimes that declare no image attachments (Grok) must not reach the
    // agent with one, whatever the turn content picked up on the way here —
    // the composer refusing the attachment is the user-facing half, this is
    // the protocol edge. Scoped to that declaration rather than to what the
    // agent advertised: ACP leaves `promptCapabilities` optional, so its
    // absence is not a denial, and reading it as one would break every
    // image-capable ACP runtime whose agent stays silent.
    if (
      !RUNTIME_CAPABILITIES[this.runtimeId].supportsImageAttachments &&
      prompt.some(isAcpImagePromptBlock)
    ) {
      throw new Error(`${this.runtimeId} does not support image input.`)
    }
    const sessionId = this.activeSessionRef.nativeSessionId
    this.cancelRequested = false
    this.beginAggregatorTurn()
    this.emit({ type: 'run_state', state: 'running' })
    this.turnInFlight = true
    const startedAt = Date.now()
    try {
      const result = await host.call((connection) =>
        connection.prompt({
          sessionId,
          prompt,
        }),
      )
      this.turnInFlight = false
      // `cancel()` may have already resolved a pending approval as
      // cancelled and raced the agent to `end_turn` before `session/cancel`
      // was processed — once cancellation was requested for this turn, its
      // outcome can only be `aborted`, regardless of what `stopReason` the
      // (possibly racing) prompt response reports.
      const aborted = this.cancelRequested || result.stopReason === 'cancelled'
      // The turn's cards are final once their files are read — before the
      // terminal run state, so the transcript that closes the turn has them.
      await Promise.all(this.diskSettlements.values())
      this.settleRunningToolCards(aborted)
      // Before the terminal run state, which closes the turn's metrics window.
      // ACP has no turn-duration field, so it is measured around the prompt
      // call the same way Codex measures its own.
      this.emit({
        type: 'turn_metrics',
        durationMs: Math.max(0, Date.now() - startedAt),
        ...(result.usage ? { usage: mapAcpTurnUsage(result.usage) } : {}),
      })
      this.emit({
        type: 'run_state',
        state: aborted ? 'aborted' : 'completed',
      })
    } catch (error) {
      this.turnInFlight = false
      this.settleRunningToolCards(true)
      throw error
    }
  }

  /** Opens a live turn: a new aggregation epoch, and no cards of its own yet. */
  private beginAggregatorTurn(): void {
    this.aggregator.beginTurn()
    this.turnToolCards.clear()
  }

  /**
   * A prompt turn is over once `session/prompt` returns — ACP reports the
   * turn's end only after the agent has stopped working on it — so no call of
   * the turn can still be running, and a card still showing `Running` is one
   * the agent never reported back on. Hermes produces exactly that on every
   * approved edit: its `session/request_permission` carries a toolCallId of
   * its own, so the approval card turns `Running` when answered while the
   * edit itself runs and completes under a different id, and nothing ever
   * addresses the approval card again.
   *
   * Such a card settles to `Success` — the state the host already gives "a
   * grant with no follow-up of its own" (`CliRuntime.respondApproval`); the
   * work it stood for has finished, and any result the agent had is on the
   * card it did report on. An aborted or failed turn settles it to `Aborted`
   * instead: the call was cut off, not finished. This is a protocol rule,
   * applied to every card of the turn alike, whichever agent produced it.
   */
  private settleRunningToolCards(aborted: boolean): void {
    const settled: ToolCallResponse = aborted
      ? { status: ToolCallResponseStatus.Aborted }
      : {
          status: ToolCallResponseStatus.Success,
          data: { type: 'text', text: '' },
        }
    for (const card of [...this.turnToolCards.values()]) {
      if (
        !card.toolCalls.some(
          ({ response }) => response.status === ToolCallResponseStatus.Running,
        )
      ) {
        continue
      }
      this.emitMessage({
        ...card,
        toolCalls: card.toolCalls.map((toolCall) =>
          toolCall.response.status === ToolCallResponseStatus.Running
            ? { ...toolCall, response: settled }
            : toolCall,
        ),
      })
    }
  }

  /**
   * Once a file-change call completes, reads each file it reported a diff for
   * and settles the diff against it (`resolveAcpWholeFileDiff`): the card is
   * redrawn from whole-file texts with real line numbers, and those texts are
   * recorded as the call's review snapshot. Done in the runtime because the
   * mapping only sees protocol messages — never the disk, the session, or the
   * snapshot store.
   *
   * Once per call. A file whose new text is past the review snapshot's size
   * cap is not read — nothing downstream could keep it.
   */
  private settleAgainstDiskOnce(toolCallId: string): void {
    const state = this.aggregator.getToolCall(toolCallId)
    const sessionRef = this.activeSessionRef
    if (
      !state ||
      !sessionRef ||
      !isAcpDiskSettlementPending(state) ||
      this.diskSettlements.has(toolCallId)
    ) {
      return
    }
    const task = this.settleAgainstDisk(state, sessionRef)
      .catch((error: unknown) => {
        console.warn('[YOLO] Failed to read ACP file change from disk', error)
      })
      .finally(() => this.diskSettlements.delete(toolCallId))
    this.diskSettlements.set(toolCallId, task)
  }

  private async settleAgainstDisk(
    state: AcpToolCallState,
    sessionRef: CliSessionRef,
  ): Promise<void> {
    const boundary = { vaultBasePath: this.options.cwd, homeDir: '' }
    const settled = await Promise.all(
      state.diffs.map(async (diff) => {
        if (diff.newText.length > MAX_SNAPSHOT_CONTENT_CHARS) return null
        let absolutePath: string
        try {
          absolutePath = resolveNativePathWithin(boundary, diff.path)
        } catch {
          return null
        }
        return resolveAcpWholeFileDiff(
          diff,
          await readNativeCurrentText(absolutePath),
        )
      }),
    )
    // The session moved on while the files were read: its cards are gone.
    if (this.activeSessionRef !== sessionRef) return
    const wholeFileDiffs = settled.filter((diff) => diff !== null)
    const messages = this.aggregator.settleToolCallAgainstDisk(
      state.toolCallId,
      wholeFileDiffs,
      this.runtimeId,
    )
    // Nothing settled draws the card exactly as before: leave it untouched.
    if (wholeFileDiffs.length === 0) return
    for (const message of messages) this.emitMessage(message)
    // Settled texts are whole files the disk bears out — what the review
    // overlay needs. A diff with no known before-text has nothing to review
    // against.
    const app = this.options.app
    if (!app) return
    await Promise.all(
      wholeFileDiffs.flatMap(({ path, oldText, newText }) =>
        oldText === undefined
          ? []
          : [
              recordCliEditReviewSnapshot({
                app,
                sessionRef,
                roundId: acpToolMessageId(state.toolCallId),
                path,
                beforeContent: oldText,
                afterContent: newText,
              }),
            ],
      ),
    )
  }

  /** Emits a transcript message, keeping `turnToolCards` in step with it. */
  private emitMessage(message: ChatMessage): void {
    if (message.role === 'tool') this.turnToolCards.set(message.id, message)
    this.emit({ type: 'message_upsert', message })
  }

  async rewriteTurn(_input: CliRewriteTurnInput): Promise<void> {
    throw new Error(
      `${this.runtimeId} does not support rewriting a sent message.`,
    )
  }

  /**
   * ACP has no dedicated compaction call, so this sends the agent's
   * compaction slash command (`AcpAgentProfile.compactCommand`, e.g.
   * Hermes's `/compress`) as an ordinary `session/prompt`. The live
   * aggregator already suppresses the resulting `user_message_chunk` echo
   * (see `mapping.ts`), so this never renders as a user turn; the agent's
   * text reply — success summary or failure reason — still renders as a
   * normal assistant message.
   *
   * Hermes reports no structured compaction event, only prose whose wording
   * may change at any time, so this never parses the reply to judge success.
   * It synthesizes `compaction_boundary` once the round trip resolves
   * without throwing; a failed compression still draws the divider, with
   * the reason left visible in the reply above it.
   */
  async compact(): Promise<void> {
    if (!this.activeSessionRef) {
      throw new Error(`${this.runtimeId} runtime is not ready.`)
    }
    const compactCommand = this.options.profile?.compactCommand
    if (!compactCommand) {
      throw new Error(`${this.runtimeId} does not support compaction.`)
    }
    const host = await this.getHost()
    const sessionId = this.activeSessionRef.nativeSessionId
    this.beginAggregatorTurn()
    await host.call((connection) =>
      connection.prompt({
        sessionId,
        prompt: toAcpPromptBlocks(compactCommand),
      }),
    )
    this.emit({
      type: 'compaction_boundary',
      boundary: {
        id: `${this.runtimeId}-compact-${Date.now()}`,
        trigger: 'manual',
      },
    })
  }

  async cancel(): Promise<void> {
    if (!this.activeSessionRef) return
    // Set before releasing pending approvals: an agent that reacts to the
    // cancelled approval by finishing the prompt with a non-`cancelled`
    // `stopReason` must still have this turn resolve as `aborted`, not race
    // `sendTurn()` to `completed`.
    this.cancelRequested = true
    for (const pending of this.pendingApprovals.values()) {
      pending.resolve(buildCancelledApprovalOutcome())
    }
    this.pendingApprovals.clear()
    if (!this.turnInFlight) return
    const host = await this.getHost()
    const sessionId = this.activeSessionRef.nativeSessionId
    await host.call((connection) => connection.cancel({ sessionId }))
  }

  async respondApproval(
    response: CliApprovalResponse,
  ): Promise<ToolCallResponse | null> {
    const pending = this.pendingApprovals.get(response.requestId)
    if (!pending) return null
    this.pendingApprovals.delete(response.requestId)
    const optionId = resolveApprovalOptionId(pending.options, response.decision)
    pending.resolve(
      optionId
        ? { outcome: { outcome: 'selected', optionId } }
        : buildCancelledApprovalOutcome(),
    )
    // A declined request, or no matching option (the outcome then went out
    // as cancelled), means the tool is not about to run.
    const settled: ToolCallResponse =
      optionId && response.decision !== 'reject'
        ? { status: ToolCallResponseStatus.Running }
        : { status: ToolCallResponseStatus.Rejected }
    // The host publishes `settled` onto the card; mirror it here so the
    // turn's end knows the card now stands at it (`settleRunningToolCards`).
    const cardId = acpToolMessageId(response.requestId)
    const card = this.turnToolCards.get(cardId)
    if (card) {
      this.turnToolCards.set(cardId, {
        ...card,
        toolCalls: card.toolCalls.map((toolCall) =>
          toolCall.request.id === response.requestId
            ? { ...toolCall, response: settled }
            : toolCall,
        ),
      })
    }
    return settled
  }

  /** ACP has no user-question request — nothing is ever pending to answer. */
  async respondQuestion(
    _response: CliQuestionResponse,
  ): Promise<ToolCallResponse | null> {
    return null
  }

  subscribe(listener: CliRuntimeEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.unregisterSession?.()
    this.unregisterSession = null
    this.detachFatal?.()
    this.detachFatal = null
    for (const pending of this.pendingApprovals.values()) {
      pending.resolve(buildCancelledApprovalOutcome())
    }
    this.pendingApprovals.clear()
    const host = this.host
    this.host = null
    if (host) {
      if (this.ownsHost) await host.dispose()
      else this.options.releaseHost?.()
    }
    this.listeners.clear()
  }

  private emit(event: CliRuntimeEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private bindSession(
    host: AcpHost,
    ref: CliSessionRef,
    fallbackFrom?: CliSessionRef,
  ): void {
    this.unregisterSession?.()
    this.aggregator.reset()
    this.activeSessionRef = ref
    if (this.skills.length > 0) {
      this.skills = []
      this.emit({ type: 'skills_changed' })
    }
    this.unregisterSession = host.registerSession(ref.nativeSessionId, {
      onUpdate: (update) => {
        // Carries context pressure rather than transcript content, so it never
        // reaches the message aggregator.
        if (update.sessionUpdate === 'usage_update') {
          const usage = mapAcpUsageUpdate(update)
          if (usage) this.emit({ type: 'context_usage', usage })
          return
        }
        // The agent changed a selector itself (leaving plan mode, say, or
        // narrowing the levels after a model switch). Tracking it keeps a
        // later write from being skipped as "already set".
        if (update.sessionUpdate === 'config_option_update') {
          this.selectors = mergeAcpConfigOptions(
            this.selectors,
            update.configOptions,
          )
          return
        }
        if (update.sessionUpdate === 'current_mode_update') {
          const mode = this.selectors.mode
          if (mode && mode.configId === null) {
            this.selectors = {
              ...this.selectors,
              mode: { ...mode, currentValue: update.currentModeId },
            }
          }
          return
        }
        if (update.sessionUpdate === 'available_commands_update') {
          const isSkill = this.options.profile?.isSkillCommand
          if (!isSkill) return
          this.skills = update.availableCommands
            .filter((command) => isSkill(command))
            .map((command) => ({
              name: command.name,
              description: command.description,
              path: `${this.runtimeId}://skills/${encodeURIComponent(command.name)}`,
            }))
          this.emit({ type: 'skills_changed' })
          return
        }
        for (const message of this.aggregator.apply(update, this.runtimeId)) {
          this.emitMessage(message)
        }
        if (
          update.sessionUpdate === 'tool_call' ||
          update.sessionUpdate === 'tool_call_update'
        ) {
          this.settleAgainstDiskOnce(update.toolCallId)
        }
      },
      onRequestPermission: (request) => this.handleRequestPermission(request),
    })
    this.emit({
      type: 'session_bound',
      ref,
      ...(fallbackFrom ? { fallbackFrom } : {}),
    })
  }

  /**
   * `openSession`'s recovery path: the requested session's host is
   * unreachable, so this tries `sessionRecovery.resolveHost()` and starts a
   * brand-new session there instead. The candidate host only becomes
   * `this.host` (via `attachHost`) once starting that session actually
   * succeeds — `host.call()` already readies the connection on its own, so
   * nothing here needs to touch runtime state before that succeeds. A
   * candidate that itself fails to produce a session must leave `this.host`,
   * its fatal listener, and any live session binding exactly as they were:
   * publishing a broken host as the primary one would strand a retry on it
   * instead of letting it re-resolve (and reuse, if still good) the original
   * host.
   */
  private async recoverSession(
    requestedRef: CliSessionRef,
  ): Promise<CliSessionHydration> {
    const host = await this.options.sessionRecovery!.resolveHost()
    const response = await host.call((connection) =>
      connection.newSession({ cwd: this.options.cwd, mcpServers: [] }),
    )
    await this.attachHost(host, false)
    this.captureSessionState(response)
    const ref: CliSessionRef = {
      runtimeId: this.runtimeId,
      nativeSessionId: response.sessionId,
    }
    return {
      ref,
      messages: [],
      compactionBoundaries: [],
      sessionFallback: { requestedRef },
    }
  }

  /** `ensureReady`'s recovery path: same idea as `recoverSession`, but binds the fresh session live instead of returning a read-only peek. */
  private async bindRecoveredSession(
    requestedRef: CliSessionRef,
  ): Promise<void> {
    const host = await this.options.sessionRecovery!.resolveHost()
    const response = await host.call((connection) =>
      connection.newSession({ cwd: this.options.cwd, mcpServers: [] }),
    )
    await this.attachHost(host, false)
    this.captureSessionState(response)
    this.bindSession(
      host,
      { runtimeId: this.runtimeId, nativeSessionId: response.sessionId },
      requestedRef,
    )
    await this.applySessionMode()
  }

  private async handleRequestPermission(
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    // YOLO is a standing authorization the user gave for this conversation,
    // so answering on their behalf executes that decision rather than
    // inventing one. The session mode above already stops most requests from
    // being sent at all; this covers what an agent gates outside that policy
    // (Hermes, for one, never routes command approvals through it).
    //
    // `approve_for_session` is the closest the protocol gets to the intent
    // "for this conversation": ACP's option kinds are only `allow_once` and
    // `allow_always`, so an agent offering both a session-scoped and a
    // permanent choice reports them under the same kind, and the option ids
    // that tell them apart are agent-defined free text. Picking the first
    // such option is therefore the most that can be done to avoid leaving a
    // permanent allow-list entry behind — it holds for Hermes, which lists
    // "Allow for session" ahead of "Allow always", but is an ordering
    // convention, not a guarantee the protocol makes.
    if (this.permissionProfile?.yoloEnabled) {
      const optionId = resolveApprovalOptionId(
        request.options,
        'approve_for_session',
      )
      if (optionId) return { outcome: { outcome: 'selected', optionId } }
    }
    const [assistant, tool] = buildPendingApprovalMessages(
      request,
      this.runtimeId,
      this.aggregator.getToolCall(request.toolCall.toolCallId),
      this.options.cwd,
    )
    this.emitMessage(assistant)
    this.emitMessage(tool)
    return new Promise<RequestPermissionResponse>((resolve) => {
      this.pendingApprovals.set(request.toolCall.toolCallId, {
        options: request.options,
        resolve,
      })
    })
  }

  private async getHost(): Promise<AcpHost> {
    if (this.disposed) {
      throw new Error(`${this.runtimeId} CLI runtime has been disposed.`)
    }
    if (this.host) {
      await this.host.ensureReady()
      return this.host
    }
    const host = this.options.resolveHost
      ? await this.options.resolveHost()
      : new AcpHost({
          runtimeId: this.runtimeId,
          clientName: this.options.clientName ?? 'obsidian-yolo',
          resolveProcessOptions: async () => ({
            command: this.options.command ?? '',
            args: this.options.args ?? [],
            cwd: this.options.cwd,
            env: this.options.env,
          }),
          createProcess: this.options.createProcess,
        })
    return this.attachHost(host, !this.options.resolveHost)
  }

  /**
   * Publishes `host` as `this.host` (unless it already is) and readies it.
   * Shared by `getHost()` and the `sessionRecovery` fallback paths so a
   * switch to a different host is picked up by every subsequent call
   * (`sendTurn`, `cancel`, ...), not just the one that triggered the switch.
   */
  private async attachHost(host: AcpHost, ownsHost: boolean): Promise<AcpHost> {
    if (this.host !== host) {
      this.detachFatal?.()
      this.host = host
      this.ownsHost = ownsHost
      this.detachFatal = host.onFatal((error) => this.handleHostFatal(error))
    }
    await host.ensureReady()
    return host
  }

  private handleHostFatal(error: Error): void {
    this.unregisterSession?.()
    this.unregisterSession = null
    this.activeSessionRef = null
    this.turnInFlight = false
    for (const pending of this.pendingApprovals.values()) {
      pending.resolve(buildCancelledApprovalOutcome())
    }
    this.pendingApprovals.clear()
    if (!this.disposed) {
      this.emit({ type: 'run_state', state: 'error', error: error.message })
    }
  }
}
