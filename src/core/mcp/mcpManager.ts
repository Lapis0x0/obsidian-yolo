import isEqual from 'lodash.isequal'
import { App, FileSystemAdapter, Platform } from 'obsidian'

import { YoloSettings } from '../../settings/schema/setting.types'
import type { ApplyViewState } from '../../types/apply-view.types'
import type {
  AssistantToolApprovalMode,
  AssistantWorkspaceScope,
} from '../../types/assistant.types'
import type { ChatMessage } from '../../types/chat'
import type { ChatModelModality } from '../../types/chat-model.types'
import {
  McpClient,
  McpDiscoveredCatalog,
  McpServerConfig,
  McpServerInfo,
  McpServerState,
  McpServerStatus,
  McpTool,
  McpToolCallResult,
} from '../../types/mcp.types'
import {
  ToolCallResponse,
  ToolCallResponseStatus,
} from '../../types/tool-call.types'
import type { PromptSourceWatcher } from '../agent/promptSourceWatcher'
import type { SubagentParentContext } from '../agent/subagent/parent-context'
import type { RagKnowledgeAccess } from '../rag/ragAccess'
import { executeBuiltinTool } from '../tools/dispatcher'
import {
  getCapabilityForTool,
  getCapabilityOverrideForTool,
  getToolDefinition,
  isBuiltinToolName,
} from '../tools/registry'
import type { ChatModeCapabilityOverrides, ToolContext } from '../tools/types'

import { InvalidToolNameException, McpNotAvailableException } from './exception'
import type { InProcessToolServer } from './inProcessToolServer'
import {
  type JsSandboxSettings,
  getJsSandboxSettings,
} from './jsSandboxSettings'
import { disposeJsSandbox } from './jsSandboxTool'
import {
  getLocalFileToolServerName,
  getLocalFileTools,
  parseLocalFsActionFromToolArgs,
} from './localFileTools'
import { McpOAuthController } from './mcpOAuthController'
import type { McpOAuthClientProvider } from './mcpOAuthProvider'
import type { McpRemoteTransportBackend } from './remoteTransport'
import {
  getToolName,
  parseToolName,
  validateServerName,
} from './tool-name-utils'
import { prewarmMcpServerToolTokenCosts } from './toolCatalogTokenCache'

type RemoteTransportModule = typeof import('./remoteTransport')

const getVaultBasePath = (app: App): string | undefined => {
  const adapter = app.vault.adapter
  return adapter instanceof FileSystemAdapter
    ? adapter.getBasePath()
    : undefined
}

export const INVALID_TOOL_ARGUMENTS_JSON_ERROR =
  'Tool arguments must be valid JSON. Please escape quotes/newlines inside string values and retry.'

const MCP_CONNECTION_CLOSED_CODE = -32000
const RECONNECT_WINDOW_MS = 60_000
const RECONNECT_MAX_ATTEMPTS = 3

/**
 * The `serverInfo` an MCP server reported during `initialize`. Only `name` is
 * required by the protocol; `title` and `description` were added later, so
 * most existing servers leave them unset and the catalog falls back to `name`
 * and then to the user's local server id.
 */
const readServerInfo = (client: McpClient): McpServerInfo | undefined => {
  const info = client.getServerVersion()
  if (!info?.name) {
    return undefined
  }
  return {
    name: info.name,
    ...(info.title ? { title: info.title } : {}),
    ...(info.description ? { description: info.description } : {}),
    ...(info.version ? { version: info.version } : {}),
  }
}

/**
 * Whether this device can reach the server. Desktop reaches every kind.
 * Mobile has no Node.js, which rules out local (stdio) servers and the local
 * callback server OAuth sign-in redirects to; and its one HTTP client that
 * gets past CORS is Obsidian's buffered `requestUrl`, which carries
 * Streamable HTTP's request/response POSTs but no long-lived stream.
 */
export const isMcpServerSupported = (config: McpServerConfig): boolean =>
  Platform.isDesktop ||
  (config.parameters.transport === 'http' && config.auth !== 'oauth')

export class McpManager {
  static readonly TOOL_NAME_DELIMITER = '__' // Delimiter for tool name construction (serverName__toolName)

  private readonly app: App
  private readonly oauthController: McpOAuthController
  private readonly openApplyReview: (state: ApplyViewState) => Promise<boolean>
  private readonly ragAccess?: RagKnowledgeAccess
  private readonly promptSourceWatcher?: PromptSourceWatcher
  private readonly runSubagent?: NonNullable<ToolContext['runSubagent']>
  private readonly moduleFileTextRendererResolver?: NonNullable<
    ToolContext['resolveModuleFileTextRenderer']
  >
  private settings: YoloSettings
  private persistDiscoveredCatalogs?: (
    catalogs: Record<string, McpDiscoveredCatalog>,
  ) => void
  /**
   * This manager's own view of `settings.mcp.discoveredCatalogs`, and the sole
   * writer of it. Persisting is asynchronous and only reaches `this.settings`
   * a tick later, so servers connecting concurrently would each read a
   * pre-write snapshot and clobber one another's entry. Owning the record here
   * makes the read-modify-write synchronous.
   */
  private discoveredCatalogs: Record<string, McpDiscoveredCatalog>
  private unsubscribeFromSettings: () => void
  private defaultEnv: Record<string, string> = {}
  private remoteTransportFactory: ReturnType<
    RemoteTransportModule['createMcpRemoteTransportFactory']
  > | null = null
  private remoteTransportModulePromise: Promise<RemoteTransportModule> | null =
    null

  private servers: McpServerState[] = [] // IMPORTANT: Always use this.updateServers() to update this array
  private connectionAborts: Map<string, AbortController> = new Map()
  private activeToolCalls: Map<string, AbortController> = new Map()
  // Track clients we close on purpose so the onclose-driven self-heal path can
  // distinguish intentional teardown from server-side connection loss.
  private intentionalClientCloses: WeakSet<McpClient> = new WeakSet()
  // Rolling-window reconnect throttle keyed by server name.
  private reconnectAttempts: Map<
    string,
    { count: number; windowStart: number }
  > = new Map()
  private allowedToolsByConversation: Map<string, Set<string>> = new Map()
  private subscribers = new Set<(servers: McpServerState[]) => void>()

  private availableToolsCache: Map<string, McpTool[]> = new Map()

  // Registry of in-process tool servers (see inProcessToolServer.ts). Keyed
  // by server name, disjoint from both `getLocalFileToolServerName()` and any
  // configured remote MCP server name — enforced in registerInProcessServer.
  private inProcessServers: Map<string, InProcessToolServer> = new Map()

  private buildExecutionAllowanceKey({
    requestToolName,
    requestArgs,
  }: {
    requestToolName: string
    requestArgs?: Record<string, unknown>
  }): string {
    try {
      const { serverName, toolName } = parseToolName(requestToolName)
      const action =
        serverName === getLocalFileToolServerName()
          ? parseLocalFsActionFromToolArgs({ toolName, args: requestArgs })
          : null
      if (serverName === getLocalFileToolServerName() && action) {
        return `${requestToolName}::${action}`
      }
    } catch {
      // ignore and fallback to tool-name-level key
    }
    return requestToolName
  }

  /**
   * Two independent gates, applied in sequence: persisted user enablement
   * (below), then, for tools already migrated into the registry, that
   * tool's own `isAvailable(ctx)` (environment availability is separate from
   * user authorization).
   *
   * `capabilityForceEnabled` is the running chat mode's grant for *this* tool
   * (see `ChatModeCapabilityOverride.forceEnabled`). It can lift the persisted
   * gate but never the `isAvailable` one: Max forcing `terminal` on must not
   * conjure a terminal on mobile.
   */
  private isLocalToolEnabled(
    toolName: string,
    capabilityForceEnabled?: boolean,
  ): boolean {
    if (!this.isLocalToolPersistedEnabled(toolName, capabilityForceEnabled)) {
      return false
    }

    // Applied uniformly rather than per-tool-name-special-cased: any
    // registered tool's `isAvailable` runs here, not just `web_search` /
    // `terminal_command`. Today those are the only two definitions that
    // declare one — `getToolDefinition(toolName)?.isAvailable` is `undefined`
    // for everything else, which the `?.` short-circuits to "available".
    if (isBuiltinToolName(toolName)) {
      const definition = getToolDefinition(toolName)
      if (
        definition?.isAvailable &&
        !definition.isAvailable({ settings: this.settings })
      ) {
        return false
      }
    }

    return true
  }

  /**
   * As of the `80_to_81` settings migration,
   * `settings.mcp.builtinCapabilityOptions` is keyed by capability id — one
   * entry per capability, no more group-key-plus-members aggregation. This
   * collapses what used to be three special-cased group checks
   * (`web_ops`/`fs_edit_ops`/`memory_ops`) plus a generic fallback into a
   * single lookup through the tool's owning capability.
   */
  private isLocalToolPersistedEnabled(
    toolName: string,
    capabilityForceEnabled?: boolean,
  ): boolean {
    if (capabilityForceEnabled) {
      return true
    }
    const capability = getCapabilityForTool(toolName)
    if (!capability) {
      // Unknown/retired local short name (e.g. a pre-v79 `fs_list`) — no
      // capability owns it, so there is nothing to disable. Matches the
      // pre-`80_to_81` fallthrough (`directDisabled` undefined => enabled).
      return true
    }
    return !(
      this.settings.mcp.builtinCapabilityOptions[capability.id]?.disabled ??
      false
    )
  }

  constructor({
    app,
    pluginId,
    settings,
    openApplyReview,
    registerSettingsListener,
    ragAccess,
    promptSourceWatcher,
    persistDiscoveredCatalogs,
    runSubagent,
    resolveModuleFileTextRenderer,
  }: {
    app: App
    pluginId: string
    settings: YoloSettings
    openApplyReview: (state: ApplyViewState) => Promise<boolean>
    registerSettingsListener: (
      listener: (settings: YoloSettings) => void,
    ) => () => void
    ragAccess?: RagKnowledgeAccess
    promptSourceWatcher?: PromptSourceWatcher
    persistDiscoveredCatalogs?: (
      catalogs: Record<string, McpDiscoveredCatalog>,
    ) => void
    runSubagent?: NonNullable<ToolContext['runSubagent']>
    resolveModuleFileTextRenderer?: NonNullable<
      ToolContext['resolveModuleFileTextRenderer']
    >
  }) {
    this.app = app
    this.oauthController = new McpOAuthController(app, pluginId)
    this.openApplyReview = openApplyReview
    this.ragAccess = ragAccess
    this.promptSourceWatcher = promptSourceWatcher
    this.persistDiscoveredCatalogs = persistDiscoveredCatalogs
    this.runSubagent = runSubagent
    this.moduleFileTextRendererResolver = resolveModuleFileTextRenderer
    this.settings = settings
    this.discoveredCatalogs = settings.mcp.discoveredCatalogs ?? {}
    this.unsubscribeFromSettings = registerSettingsListener((newSettings) => {
      void this.handleSettingsUpdate(newSettings).catch((error) => {
        console.error('[YOLO] Failed to handle MCP settings update:', error)
      })
    })
  }

  public async initialize() {
    // Desktop only: local servers launch with the login shell's environment.
    // Mobile loads no transport code until a server it can reach connects.
    if (Platform.isDesktop) {
      const { shellEnvSync } = await import('shell-env')
      this.defaultEnv = shellEnvSync()
      const remoteTransport = await this.loadRemoteTransportModule()
      this.remoteTransportFactory =
        remoteTransport.createMcpRemoteTransportFactory({
          env: this.defaultEnv,
        })
    }

    // Connect via the shared settings-update path so initial probes also
    // participate in the per-server abort/discard model. Without this, a
    // toggle-off during startup could be clobbered by the initial probe
    // resolving with the stale enabled:true config.
    await this.handleSettingsUpdate(this.settings)
  }

  public cleanup() {
    // Cancel any in-flight connection attempts so their late results don't
    // try to mutate this manager after teardown.
    for (const controller of this.connectionAborts.values()) {
      controller.abort()
    }
    this.connectionAborts.clear()

    // Disconnect all clients
    void Promise.all(
      this.servers
        .filter((s) => s.status === McpServerStatus.Connected)
        .map((s) => this.closeClient(s.client)),
    )

    if (this.unsubscribeFromSettings) {
      this.unsubscribeFromSettings()
    }

    this.servers = []
    this.inProcessServers.clear()
    this.remoteTransportFactory = null
    this.remoteTransportModulePromise = null
    this.subscribers.clear()
    this.activeToolCalls.clear()
    this.reconnectAttempts.clear()
    this.oauthController.close()
    disposeJsSandbox()
  }

  private loadRemoteTransportModule(): Promise<RemoteTransportModule> {
    if (!this.remoteTransportModulePromise) {
      this.remoteTransportModulePromise = import('./remoteTransport')
    }

    return this.remoteTransportModulePromise
  }

  public getServers() {
    return this.servers
  }

  /**
   * Looks up the module-owned text form for a file extension (see
   * `ToolContext['resolveModuleFileTextRenderer']`'s doc comment). `fs_read`
   * reaches this through `ToolContext` on every builtin-tool call; the
   * @mention `full` path in `requestContextBuilder.ts` needs the identical
   * lookup outside of a tool call, so it's exposed here as well rather than
   * threading a second, separate DI path down to the same registry.
   */
  public resolveModuleFileTextRenderer(
    extension: string,
  ): ReturnType<NonNullable<ToolContext['resolveModuleFileTextRenderer']>> {
    return this.moduleFileTextRendererResolver?.(extension) ?? null
  }

  /**
   * Snapshot of the global JS sandbox configuration. Exposed so the agent
   * runtime, tool gateway, and context estimators can read the same source
   * the proxy handler uses at execution time — keeping the LLM-facing
   * description and actual capability set in lockstep.
   */
  public getJsSandboxSettings(): JsSandboxSettings {
    return getJsSandboxSettings(this.settings)
  }

  public getSettingsSnapshot(): YoloSettings {
    return this.settings
  }

  public subscribeServersChange(callback: (servers: McpServerState[]) => void) {
    this.subscribers.add(callback)
    return () => this.subscribers.delete(callback)
  }

  public async hasOAuthCredential(
    serverId: string,
    serverUrl: string,
  ): Promise<boolean> {
    return await this.oauthController.hasCredential(serverId, serverUrl)
  }

  public discardOAuthDraft(draftId: string): void {
    this.oauthController.discardDraft(draftId)
  }

  public async commitOAuthDraft(
    draftId: string,
    serverId: string,
  ): Promise<() => Promise<void>> {
    return await this.oauthController.commitDraft(draftId, serverId)
  }

  public async moveOAuthCredential(
    fromServerId: string,
    toServerId: string,
    serverUrl: string,
  ): Promise<(() => Promise<void>) | null> {
    return await this.oauthController.moveCredential(
      fromServerId,
      toServerId,
      serverUrl,
    )
  }

  public async clearOAuthCredential(serverId: string): Promise<void> {
    await this.oauthController.clearCredential(serverId)
  }

  public async authorizeOAuthDraft({
    draftId,
    serverId,
    serverUrl,
    signal,
  }: {
    draftId: string
    serverId: string
    serverUrl: string
    signal?: AbortSignal
  }): Promise<void> {
    if (!Platform.isDesktop) {
      throw new McpNotAvailableException()
    }

    const parsedUrl = new URL(serverUrl)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('OAuth requires an HTTP or HTTPS MCP server URL.')
    }

    const provider = await this.oauthController.createDraftProvider(
      draftId,
      serverUrl,
    )
    if (signal?.aborted) {
      this.oauthController.discardDraft(draftId)
      throw new Error('OAuth authorization was cancelled.')
    }
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { UnauthorizedError } = await import(
      '@modelcontextprotocol/sdk/client/auth.js'
    )
    const remoteTransport = await this.loadRemoteTransportModule()
    const parameters = { transport: 'http' as const, url: serverUrl }

    const connectWithBackend = async (
      backend: McpRemoteTransportBackend,
    ): Promise<void> => {
      let client = new Client({ name: serverId, version: '1.0.0' })
      let transport = await this.createClientTransport(parameters, {
        httpBackend: backend,
        oauthProvider: provider,
      })

      try {
        try {
          await client.connect(transport, signal ? { signal } : undefined)
        } catch (error) {
          if (!(error instanceof UnauthorizedError)) throw error

          const code = await provider.waitForAuthorizationCode()
          if (!('finishAuth' in transport)) {
            throw new Error('OAuth is unavailable for this MCP transport.')
          }
          await transport.finishAuth(code)
          await client.close().catch(() => undefined)

          client = new Client({ name: serverId, version: '1.0.0' })
          transport = await this.createClientTransport(parameters, {
            httpBackend: backend,
            oauthProvider: provider,
          })
          await client.connect(transport, signal ? { signal } : undefined)
        }

        await client.listTools({}, signal ? { signal } : undefined)
      } finally {
        await client.close().catch(() => undefined)
      }
    }

    try {
      await connectWithBackend('chromium-fetch')
    } catch (error) {
      if (
        !signal?.aborted &&
        remoteTransport.shouldRetryMcpHttpWithJsonBackend({
          params: parameters,
          error,
        })
      ) {
        await connectWithBackend('obsidian-request-url-json')
      } else {
        throw error
      }
    }

    if (!provider.getCredential().tokens) {
      throw new Error('This MCP server did not request OAuth authorization.')
    }
  }

  /**
   * Record what a server just reported about itself, so the model-facing tool
   * catalog can be built from configuration alone (see
   * `settings.mcp.discoveredCatalogs`). Writes only on an actual change: a
   * stable setup therefore persists nothing after its first successful
   * connect, and the frozen system-prompt snapshot is not evicted on every
   * reconnect.
   *
   * Entries for servers no longer present in settings are pruned here rather
   * than on removal — a server can be deleted while this manager is torn
   * down, and the next connect is the first moment we are guaranteed to run.
   */
  private rememberDiscoveredCatalog(
    serverName: string,
    tools: readonly McpTool[],
    serverInfo: McpServerInfo | undefined,
  ): void {
    if (!this.persistDiscoveredCatalogs) {
      return
    }
    const configuredNames = new Set(
      this.settings.mcp.servers.map((server) => server.id),
    )
    const existing = this.discoveredCatalogs
    const next: Record<string, McpDiscoveredCatalog> = {}
    for (const [name, catalog] of Object.entries(existing)) {
      if (configuredNames.has(name)) {
        next[name] = catalog
      }
    }
    // Short (server-side) tool names, not FQNs: the record is already keyed by
    // the local server id, and the FQN delimiter belongs to the catalog
    // builder rather than to persisted data. Sorted because server order is
    // not guaranteed stable across connects, and an unchanged server must not
    // look like a change.
    next[serverName] = {
      ...(serverInfo ? { serverInfo } : {}),
      toolNames: tools.map((tool) => tool.name).sort(),
    }
    if (isEqual(next, existing)) {
      return
    }
    this.discoveredCatalogs = next
    this.persistDiscoveredCatalogs(next)
  }

  public async handleSettingsUpdate(settings: YoloSettings) {
    this.settings = settings
    for (const server of this.servers) {
      if (
        server.status === McpServerStatus.Connected &&
        this.shouldPrewarmToolTokenCosts(server.name)
      ) {
        prewarmMcpServerToolTokenCosts(server.name, server.tools)
      }
    }
    const updatedServers = settings.mcp.servers.map(
      (serverConfig: McpServerConfig): McpServerState => {
        const existingServer = this.servers.find(
          (s) => s.name === serverConfig.id,
        )
        if (
          existingServer &&
          isEqual(existingServer.config.parameters, serverConfig.parameters) &&
          existingServer.config.auth === serverConfig.auth &&
          existingServer.config.enabled === serverConfig.enabled
        ) {
          // Server is already up to date
          return {
            ...existingServer,
            config: serverConfig,
          }
        }
        // Any user-driven change (toggle / parameter edit) resets the
        // auto-reconnect throttle so a fresh window starts.
        this.reconnectAttempts.delete(serverConfig.id)
        // Disabled servers, and those this device cannot reach, don't probe —
        // emit Disconnected directly so the UI doesn't briefly flash
        // Connecting before settling.
        if (!serverConfig.enabled || !isMcpServerSupported(serverConfig)) {
          return {
            name: serverConfig.id,
            config: serverConfig,
            status: McpServerStatus.Disconnected,
          }
        }
        return {
          name: serverConfig.id,
          config: serverConfig,
          status: McpServerStatus.Connecting,
        }
      },
    )

    // Servers removed from settings entirely should also drop their throttle
    // state so a future re-add starts clean.
    const nextNames = new Set(updatedServers.map((s) => s.name))
    for (const name of Array.from(this.reconnectAttempts.keys())) {
      if (!nextNames.has(name)) {
        this.reconnectAttempts.delete(name)
      }
    }

    // Cancel in-flight attempts for servers that won't probe in this round —
    // either removed from settings entirely, or kept but no longer Connecting
    // (e.g. just disabled, or unchanged and reused). The Promise.all below
    // only registers controllers for Connecting entries, so anything else
    // must release its previous controller here.
    const stillProbing = new Set(
      updatedServers
        .filter((s) => s.status === McpServerStatus.Connecting)
        .map((s) => s.name),
    )
    for (const [name, controller] of this.connectionAborts) {
      if (!stillProbing.has(name)) {
        controller.abort()
        this.connectionAborts.delete(name)
      }
    }

    this.updateServers(updatedServers)

    await Promise.all(
      updatedServers
        .filter((s) => s.status === McpServerStatus.Connecting)
        .map(async (s) => {
          // Supersede any in-flight attempt for this server. Whatever it ends
          // up returning will be discarded by the signal check below.
          this.connectionAborts.get(s.name)?.abort()
          const controller = new AbortController()
          this.connectionAborts.set(s.name, controller)

          const server = await this.connectServer(s.config, controller.signal)

          if (controller.signal.aborted) {
            // A newer settings update (or cleanup) has invalidated this attempt.
            // If we managed to connect anyway, close the orphan client.
            if (server.status === McpServerStatus.Connected) {
              void this.closeClient(server.client)
            }
            return
          }

          // Only clear the map entry if we are still the current attempt.
          if (this.connectionAborts.get(s.name) === controller) {
            this.connectionAborts.delete(s.name)
          }

          this.updateServers((prevServers) =>
            prevServers.map((prevServer) =>
              prevServer.name === server.name ? server : prevServer,
            ),
          )
        }),
    )
  }

  private notifySubscribers() {
    for (const cb of this.subscribers) cb(this.servers)
  }

  private updateServers(
    newServersOrUpdater?:
      | McpServerState[]
      | ((prevServers: McpServerState[]) => McpServerState[]),
  ) {
    const currentServers = this.servers
    const nextServers =
      typeof newServersOrUpdater === 'function'
        ? newServersOrUpdater(currentServers)
        : (newServersOrUpdater ?? currentServers)

    // Find clients that need to be disconnected
    const clientsToDisconnect = currentServers
      .filter((server) => server.status === McpServerStatus.Connected)
      .map((server) => server.client)
      .filter(
        (client) =>
          !nextServers.some(
            (server) =>
              server.status === McpServerStatus.Connected &&
              server.client === client,
          ),
      )

    // Disconnect clients in the background
    if (clientsToDisconnect.length > 0) {
      void Promise.all(
        clientsToDisconnect.map((client) => this.closeClient(client)),
      )
    }

    this.servers = nextServers
    this.availableToolsCache.clear() // Invalidate available tools cache
    this.notifySubscribers() // Should call after invalidating the cache
  }

  private async connectServer(
    serverConfig: McpServerConfig,
    signal?: AbortSignal,
  ): Promise<McpServerState> {
    const { id: name, parameters: serverParams, enabled } = serverConfig

    if (!enabled) {
      return {
        name,
        config: serverConfig,
        status: McpServerStatus.Disconnected,
      }
    }

    try {
      validateServerName(name)
    } catch (error) {
      console.error(`[YOLO] Invalid MCP server name "${name}":`, error)
      return {
        name,
        config: serverConfig,
        status: McpServerStatus.Error,
        error: error as Error,
      }
    }

    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const createClient = () => {
      const nextClient = new Client({ name, version: '1.0.0' })

      // Self-heal hook: fires when the underlying transport closes for any
      // reason (including our own close() calls). The intentional-closes
      // WeakSet inside the handler short-circuits planned teardowns.
      nextClient.onclose = () => {
        this.handleUnexpectedServerClose(name, nextClient)
      }

      return nextClient
    }
    let client = createClient()

    // The SDK only forwards `signal` to the initialize request, not to
    // `transport.start()`. Bind an abort listener that force-closes the client
    // so SSE/WS handshakes and stdio spawns are torn down promptly.
    const abortListener = () => {
      void this.closeClient(client).catch(() => {
        /* best-effort teardown */
      })
    }
    signal?.addEventListener('abort', abortListener, { once: true })

    // The dynamic import above is awaited, so `signal` may already have aborted
    // before the listener was attached. Bail out before opening a transport.
    if (signal?.aborted) {
      signal.removeEventListener('abort', abortListener)
      return {
        name,
        config: serverConfig,
        status: McpServerStatus.Disconnected,
      }
    }

    // Chromium fetch streams, but on mobile CORS stops it at most servers;
    // `requestUrl` bypasses CORS and is the only way through there.
    let remoteTransportBackend: McpRemoteTransportBackend = Platform.isDesktop
      ? 'chromium-fetch'
      : 'obsidian-request-url-json'
    let oauthProvider: McpOAuthClientProvider | undefined

    try {
      if (serverConfig.auth === 'oauth' && serverParams.transport === 'http') {
        oauthProvider = await this.oauthController.createRuntimeProvider(
          name,
          serverParams.url,
        )
      }
      const transport = await this.createClientTransport(serverParams, {
        httpBackend: remoteTransportBackend,
        oauthProvider,
      })
      await client.connect(transport, signal ? { signal } : undefined)
    } catch (error) {
      const remoteTransport = await this.loadRemoteTransportModule()
      const remoteTransportContext =
        remoteTransport.getMcpRemoteTransportContext(
          serverParams,
          remoteTransportBackend,
        )

      if (
        !signal?.aborted &&
        remoteTransportBackend === 'chromium-fetch' &&
        remoteTransport.shouldRetryMcpHttpWithJsonBackend({
          params: serverParams,
          error,
        })
      ) {
        console.warn(
          `[YOLO] MCP server "${name}" HTTP connection failed with Chromium fetch; retrying with Obsidian requestUrl JSON backend.`,
          error,
        )
        await this.closeClient(client).catch(() => {
          /* best-effort teardown */
        })
        client = createClient()
        remoteTransportBackend = 'obsidian-request-url-json'

        try {
          const transport = await this.createClientTransport(serverParams, {
            httpBackend: remoteTransportBackend,
            oauthProvider,
          })
          await client.connect(transport, signal ? { signal } : undefined)
        } catch (fallbackError) {
          signal?.removeEventListener('abort', abortListener)
          const fallbackRemoteTransportContext =
            remoteTransport.getMcpRemoteTransportContext(
              serverParams,
              remoteTransportBackend,
            )
          console.error(
            `[YOLO] Failed to connect to MCP server "${name}" with Obsidian requestUrl JSON backend:`,
            fallbackRemoteTransportContext
              ? remoteTransport.getMcpRemoteTransportDiagnostics(
                  fallbackRemoteTransportContext,
                )
              : { transport: serverParams.transport },
            fallbackError,
          )
          return {
            name,
            config: serverConfig,
            status: McpServerStatus.Error,
            error: fallbackRemoteTransportContext
              ? remoteTransport.createMcpRemoteTransportError({
                  serverName: name,
                  action: 'connect',
                  context: fallbackRemoteTransportContext,
                  error: fallbackError,
                })
              : new Error(
                  `Failed to connect to MCP server ${name}: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`,
                ),
          }
        }
      } else {
        signal?.removeEventListener('abort', abortListener)
        console.error(
          `[YOLO] Failed to connect to MCP server "${name}":`,
          remoteTransportContext
            ? remoteTransport.getMcpRemoteTransportDiagnostics(
                remoteTransportContext,
              )
            : { transport: serverParams.transport },
          error,
        )
        return {
          name,
          config: serverConfig,
          status: McpServerStatus.Error,
          error: remoteTransportContext
            ? remoteTransport.createMcpRemoteTransportError({
                serverName: name,
                action: 'connect',
                context: remoteTransportContext,
                error,
              })
            : new Error(
                `Failed to connect to MCP server ${name}: ${error instanceof Error ? error.message : String(error)}`,
              ),
        }
      }
    }

    try {
      const toolList = await client.listTools(
        {},
        signal ? { signal } : undefined,
      )
      if (this.shouldPrewarmToolTokenCosts(name)) {
        prewarmMcpServerToolTokenCosts(name, toolList.tools)
      }
      signal?.removeEventListener('abort', abortListener)
      const serverInfo = readServerInfo(client)
      this.rememberDiscoveredCatalog(name, toolList.tools, serverInfo)
      return {
        name,
        config: serverConfig,
        status: McpServerStatus.Connected,
        client,
        tools: toolList.tools,
        ...(serverInfo ? { serverInfo } : {}),
      }
    } catch (error) {
      signal?.removeEventListener('abort', abortListener)
      // The connect step succeeded, so the transport is live. The Error state
      // we return below has no `client` field, which means updateServers()'s
      // diff cannot reach it — close it here to avoid leaking the transport.
      void this.closeClient(client).catch(() => {
        /* best-effort teardown */
      })
      const remoteTransport = await this.loadRemoteTransportModule()
      const remoteTransportContext =
        remoteTransport.getMcpRemoteTransportContext(
          serverParams,
          remoteTransportBackend,
        )
      console.error(
        `[YOLO] Failed to list tools for MCP server "${name}":`,
        remoteTransportContext
          ? remoteTransport.getMcpRemoteTransportDiagnostics(
              remoteTransportContext,
            )
          : { transport: serverParams.transport },
        error,
      )
      return {
        name,
        config: serverConfig,
        status: McpServerStatus.Error,
        error: remoteTransportContext
          ? remoteTransport.createMcpRemoteTransportError({
              serverName: name,
              action: 'list tools',
              context: remoteTransportContext,
              error,
            })
          : new Error(
              `Failed to list tools for MCP server ${name}: ${error instanceof Error ? error.message : String(error)}`,
            ),
      }
    }
  }

  private async createClientTransport(
    serverParams: McpServerConfig['parameters'],
    options: {
      httpBackend?: McpRemoteTransportBackend
      oauthProvider?: McpOAuthClientProvider
    } = {},
  ) {
    switch (serverParams.transport) {
      case 'stdio': {
        const { StdioClientTransport } = await import(
          '@modelcontextprotocol/sdk/client/stdio.js'
        )
        return new StdioClientTransport({
          command: serverParams.command,
          args: serverParams.args,
          cwd: serverParams.cwd,
          env: {
            ...this.defaultEnv,
            ...(serverParams.env ?? {}),
          },
        })
      }
      case 'http': {
        const { StreamableHTTPClientTransport } = await import(
          '@modelcontextprotocol/sdk/client/streamableHttp.js'
        )
        const remoteTransport = await this.loadRemoteTransportModule()
        const remoteTransportFactory =
          this.remoteTransportFactory ??
          remoteTransport.createMcpRemoteTransportFactory({
            env: this.defaultEnv ?? {},
          })
        return new StreamableHTTPClientTransport(new URL(serverParams.url), {
          ...remoteTransportFactory.createHttpOptions(
            serverParams,
            options.httpBackend,
          ),
          ...(options.oauthProvider
            ? { authProvider: options.oauthProvider }
            : {}),
        })
      }
      case 'sse': {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- SSEClientTransport is deprecated but still required for legacy SSE servers during MCP migration period
        const { SSEClientTransport } = await import(
          '@modelcontextprotocol/sdk/client/sse.js'
        )
        const remoteTransport = await this.loadRemoteTransportModule()
        const remoteTransportFactory =
          this.remoteTransportFactory ??
          remoteTransport.createMcpRemoteTransportFactory({
            env: this.defaultEnv ?? {},
          })
        return new SSEClientTransport(new URL(serverParams.url), {
          ...remoteTransportFactory.createSseOptions(serverParams),
        })
      }
      case 'ws': {
        const { WebSocketClientTransport } = await import(
          '@modelcontextprotocol/sdk/client/websocket.js'
        )
        return new WebSocketClientTransport(new URL(serverParams.url))
      }
      default: {
        const exhaustiveCheck: never = serverParams
        throw new Error(
          `Unsupported MCP transport: ${JSON.stringify(exhaustiveCheck)}`,
        )
      }
    }
  }

  private getAvailableToolsCacheKey(
    chatModelModalities: ChatModelModality[] | undefined,
    capabilityOverrides: ChatModeCapabilityOverrides | undefined,
  ): string {
    // Modalities are part of the cache key because built-in tool schemas
    // (notably fs_read) are tailored per-model. Sort to be stable across the
    // few call sites that may pass them in different order.
    const modalityFingerprint = chatModelModalities
      ? [...chatModelModalities].sort().join(',')
      : 'superset'
    // Only `forceEnabled` changes which tools are listed, so only it belongs
    // in the key — an Agent run and a Max run must not share an entry, but
    // two Max runs must.
    const forcedFingerprint = capabilityOverrides
      ? [...capabilityOverrides]
          .filter(([, override]) => override.forceEnabled)
          .map(([id]) => id)
          .sort()
          .join(',')
      : ''
    return `${modalityFingerprint}|${forcedFingerprint}`
  }

  private shouldPrewarmToolTokenCosts(serverName: string): boolean {
    const assistants = this.settings.assistants ?? []
    // With no saved Agent yet, runtime still uses Auto. Otherwise an explicit
    // server policy on every Agent means the threshold budget is never read.
    return (
      assistants.length === 0 ||
      assistants.some(
        (assistant) =>
          assistant.toolServerPreferences?.[serverName]?.disclosureMode ===
          undefined,
      )
    )
  }

  /**
   * Register an in-process tool server. Its tools become reachable through
   * `listAvailableTools`/`callTool`/`isToolExecutionAllowed`/`abortToolCall`
   * immediately, prefixed as `${serverName}__${toolName}` like any other
   * server. Returns a dispose function that unregisters it; call it when the
   * server's tools should stop being offered (e.g. when the owning run
   * ends). Disposing is idempotent.
   *
   * Throws if `serverName` fails MCP server-name validation, is the reserved
   * local-file-tool server name, or collides with an already-registered
   * in-process server or a currently configured remote MCP server.
   */
  public registerInProcessServer(
    serverName: string,
    server: InProcessToolServer,
  ): () => void {
    // In-process registration is host-controlled (never fed a user-supplied
    // name), so it's the one legitimate user of the reserved
    // `module-mode-` prefix (see `moduleChatModeRegistry.ts`).
    validateServerName(serverName, { allowReservedPrefix: true })
    if (serverName === getLocalFileToolServerName()) {
      throw new Error(
        `Tool server name "${serverName}" is reserved for built-in local tools.`,
      )
    }
    if (this.inProcessServers.has(serverName)) {
      throw new Error(
        `An in-process tool server named "${serverName}" is already registered.`,
      )
    }
    if (this.servers.some((existing) => existing.name === serverName)) {
      throw new Error(
        `Tool server name "${serverName}" conflicts with a configured MCP server.`,
      )
    }

    this.inProcessServers.set(serverName, server)
    this.availableToolsCache.clear()

    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      // Only remove if we're still the registered instance for this name —
      // guards against a stale dispose call outliving a later re-registration
      // of the same name after a prior, already-completed dispose.
      if (this.inProcessServers.get(serverName) === server) {
        this.inProcessServers.delete(serverName)
        this.availableToolsCache.clear()
      }
    }
  }

  private listInProcessServerTools(): McpTool[] {
    const tools: McpTool[] = []
    for (const [serverName, server] of this.inProcessServers) {
      for (const tool of server.listTools()) {
        tools.push({ ...tool, name: getToolName(serverName, tool.name) })
      }
    }
    return tools
  }

  public async listAvailableTools({
    chatModelModalities,
    capabilityOverrides,
  }: {
    chatModelModalities?: ChatModelModality[]
    /** The running chat mode's capability grant; see `AgentToolGateway`. */
    capabilityOverrides?: ChatModeCapabilityOverrides
  } = {}): Promise<McpTool[]> {
    const cacheKey = this.getAvailableToolsCacheKey(
      chatModelModalities,
      capabilityOverrides,
    )
    const cached = this.availableToolsCache.get(cacheKey)
    if (cached) {
      return cached
    }

    // `connectServer` owns tools/list and stores the resulting catalog on the
    // connected server state. Request preparation must only materialize that
    // snapshot: asking the remote server again here made every cache miss
    // (including model-modality variants that only affect builtins) pay a
    // network round trip on the LLM hot path.
    const availableTools = this.servers.flatMap((server): McpTool[] => {
      if (server.status !== McpServerStatus.Connected) {
        return []
      }
      return server.tools
        .filter((tool) => !server.config.toolOptions[tool.name]?.disabled)
        .map((tool) => ({
          ...tool,
          name: getToolName(server.name, tool.name),
        }))
    })

    const builtinTools = getLocalFileTools({
      vaultBasePath: getVaultBasePath(this.app),
      chatModelModalities,
    })
      .filter((tool) =>
        this.isLocalToolEnabled(
          tool.name,
          getCapabilityOverrideForTool(capabilityOverrides, tool.name)
            ?.forceEnabled,
        ),
      )
      .map((tool) => ({
        ...tool,
        name: getToolName(getLocalFileToolServerName(), tool.name),
      }))

    // Registered in-process servers (see registerInProcessServer) are always
    // surfaced: a server only ends up in the registry because a caller
    // explicitly opted in for this run, so listing its tools needs no
    // separate opt-in flag.
    const nextTools = [
      ...availableTools,
      ...builtinTools,
      ...this.listInProcessServerTools(),
    ]

    this.availableToolsCache.set(cacheKey, [...nextTools])
    return nextTools
  }

  public allowToolForConversation(
    requestToolName: string,
    conversationId: string,
    requestArgs?: Record<string, unknown>,
    /**
     * Permissions this same approval also grants, beyond the call's own tool
     * and argument-derived keys — today only the vault-boundary key, so that
     * one "always allow" on a call reaching outside the vault covers every
     * tool that can reach outside it.
     */
    extraAllowanceKeys?: readonly string[],
  ): void {
    const allowanceKey = this.buildExecutionAllowanceKey({
      requestToolName,
      requestArgs,
    })
    for (const key of [
      allowanceKey,
      requestToolName,
      ...(extraAllowanceKeys ?? []),
    ]) {
      this.grantExecutionAllowance(key, conversationId)
    }
  }

  /**
   * Adds a bare allowance key to a conversation's granted set. The set is the
   * same one `allowToolForConversation` writes and `isToolExecutionAllowed`
   * reads; this is simply the "grant exactly this permission" entry point,
   * for permissions that are not derived from a tool name plus arguments.
   */
  public grantExecutionAllowance(
    allowanceKey: string,
    conversationId: string,
  ): void {
    let allowedTools = this.allowedToolsByConversation.get(conversationId)
    if (!allowedTools) {
      allowedTools = new Set<string>()
      this.allowedToolsByConversation.set(conversationId, allowedTools)
    }
    allowedTools.add(allowanceKey)
  }

  /**
   * Exact membership test for one allowance key — deliberately *not*
   * `isToolExecutionAllowed`, which also honors the bare tool name. A
   * standing "always allow this tool" must not silently satisfy a distinct
   * permission such as the vault boundary.
   */
  public isExecutionAllowanceGranted(
    allowanceKey: string,
    conversationId?: string,
  ): boolean {
    if (!conversationId) return false
    return (
      this.allowedToolsByConversation.get(conversationId)?.has(allowanceKey) ??
      false
    )
  }

  public isToolExecutionAllowed({
    requestToolName,
    conversationId,
    requestArgs,
    requireAutoExecution = false,
    capabilityForceEnabled,
  }: {
    requestToolName: string
    conversationId?: string
    requestArgs?: Record<string, unknown>
    requireAutoExecution?: boolean
    /**
     * The running chat mode grants this call's capability unconditionally;
     * see `ChatModeCapabilityOverride.forceEnabled`.
     */
    capabilityForceEnabled?: boolean
  }): boolean {
    try {
      const { serverName, toolName } = parseToolName(requestToolName)
      if (serverName === getLocalFileToolServerName()) {
        if (!this.isLocalToolEnabled(toolName, capabilityForceEnabled)) {
          return false
        }
      } else if (this.inProcessServers.has(serverName)) {
        // Registered in-process servers have no user-facing enable/disable
        // toggle — being registered for this run is authorization enough.
        // Still verify the tool is actually one this server offers.
        const registered = this.inProcessServers.get(serverName)
        if (!registered?.listTools().some((tool) => tool.name === toolName)) {
          return false
        }
      } else {
        const server = this.servers.find((server) => server.name === serverName)
        if (!server) {
          return false
        }
        const toolOption = server.config.toolOptions[toolName]
        if (toolOption?.disabled ?? false) {
          return false
        }
      }

      if (!conversationId) {
        return requireAutoExecution
      }

      const allowanceKey = this.buildExecutionAllowanceKey({
        requestToolName,
        requestArgs,
      })
      if (
        this.allowedToolsByConversation
          .get(conversationId)
          ?.has(allowanceKey) ||
        this.allowedToolsByConversation
          .get(conversationId)
          ?.has(requestToolName)
      ) {
        return true
      }

      return requireAutoExecution
    } catch (error) {
      if (error instanceof InvalidToolNameException) {
        return false
      }
      throw error
    }
  }

  public async callTool({
    name,
    args,
    id,
    conversationId,
    roundId,
    conversationMessages,
    signal,
    requireReview = false,
    chatModelId,
    workspaceScope,
    allowedSkillPaths,
    subagentParentContext,
    bashApprovalMode,
    bashReadOnly,
    capabilityForceEnabled,
  }: {
    name: string
    args?: Record<string, unknown> | undefined
    id?: string
    conversationId?: string
    roundId?: string
    conversationMessages?: ChatMessage[]
    signal?: AbortSignal
    requireReview?: boolean
    chatModelId?: string
    workspaceScope?: AssistantWorkspaceScope
    allowedSkillPaths?: readonly string[]
    subagentParentContext?: SubagentParentContext
    /** Effective approval tier for the bash tool; see tool-gateway.ts. */
    bashApprovalMode?: AssistantToolApprovalMode
    /** Forces the structurally read-only bash variant; see tool-gateway.ts. */
    bashReadOnly?: boolean
    /**
     * The running chat mode grants this call's capability unconditionally.
     * Callers that reach here without the gateway (post-approval execution,
     * the chat UI's recovery path) read it off the request's own
     * `metadata.executionConstraints` snapshot, exactly as they do for
     * `bashReadOnly`.
     */
    capabilityForceEnabled?: boolean
  }): Promise<ToolCallResponse> {
    const toolAbortController = new AbortController()
    if (id !== undefined) {
      const existingAbortController = this.activeToolCalls.get(id)
      if (existingAbortController) {
        existingAbortController.abort()
      }
      this.activeToolCalls.set(id, toolAbortController)
    }
    const compositeSignal = toolAbortController.signal
    if (signal) {
      signal.addEventListener('abort', () => toolAbortController.abort())
    }

    // Hoisted so the catch branch can route ConnectionClosed errors back to
    // the right server for self-healing.
    let remoteServerName: string | undefined
    let remoteClient: McpClient | undefined

    try {
      const { serverName, toolName } = parseToolName(name)
      const parsedArgs: Record<string, unknown> | undefined = args

      if (serverName === getLocalFileToolServerName()) {
        if (!this.isLocalToolEnabled(toolName, capabilityForceEnabled)) {
          throw new Error(`Built-in tool ${toolName} is disabled`)
        }
        // Every built-in tool executes through the registry dispatcher.
        // `executeBuiltinTool` rejects unregistered names itself, so no
        // membership test is needed here.
        //
        // `localFileTools.ts` must never import the *dispatcher*. It does
        // read the registry (its `getLocalFileTools()` catalog is built from
        // `getMcpTool` projections), and each tool's
        // `definition.ts` imports shared helpers back out of it — so an
        // import of `dispatcher.ts` there would close a module-init cycle
        // through every definition. That cycle already broke `fs_read`'s
        // schema literal once during this migration.
        const localResult = await executeBuiltinTool(
          toolName,
          parsedArgs ?? {},
          {
            app: this.app,
            settings: this.settings,
            openApplyReview: this.openApplyReview,
            ragAccess: this.ragAccess,
            conversationId,
            conversationMessages,
            roundId,
            toolCallId: id,
            requireReview,
            signal: compositeSignal,
            chatModelId,
            workspaceScope,
            allowedSkillPaths,
            // No `runContext`: `ToolContext` doesn't carry it (see that
            // type's doc comment in `core/tools/types.ts` for why it was
            // dropped rather than opacified). It was a `callTool` parameter
            // only to feed the old `callLocalFileTool` switch, so it left
            // that signature along with it.
            subagentParentContext,
            // The composition root owns subagent creation. McpManager only
            // forwards the injected capability, keeping MCP/tool dispatch
            // independent from the native agent runtime.
            runSubagent: this.runSubagent,
            promptSourceWatcher: this.promptSourceWatcher,
            bashApprovalMode,
            bashReadOnly,
            resolveModuleFileTextRenderer: this.moduleFileTextRendererResolver,
          },
        )
        if (localResult.status === ToolCallResponseStatus.Success) {
          return {
            status: ToolCallResponseStatus.Success,
            data: {
              type: 'text',
              text: localResult.text,
              contentParts: localResult.contentParts,
              metadata: localResult.metadata,
            },
          }
        }
        if (localResult.status === ToolCallResponseStatus.Aborted) {
          return {
            status: ToolCallResponseStatus.Aborted,
            // 透传中断时已采集的部分输出（外部 CLI 等场景）
            ...(localResult.data !== undefined && { data: localResult.data }),
          }
        }
        if (localResult.status === ToolCallResponseStatus.Rejected) {
          return {
            status: ToolCallResponseStatus.Rejected,
            ...(localResult.reason !== undefined && {
              reason: localResult.reason,
            }),
          }
        }
        return {
          status: ToolCallResponseStatus.Error,
          error: localResult.error,
        }
      }

      const inProcessServer = this.inProcessServers.get(serverName)
      if (inProcessServer) {
        // A thrown/rejected error here falls through to the catch block
        // below, which already converts it into an Error-status response —
        // no separate try/catch needed just to keep the handler from
        // crashing the caller.
        return await inProcessServer.callTool({
          toolName,
          args: parsedArgs ?? {},
          signal: compositeSignal,
        })
      }

      const server = this.servers.find((server) => server.name === serverName)
      if (!server) {
        throw new Error(`MCP server ${serverName} not found`)
      }
      if (server.status !== McpServerStatus.Connected) {
        throw new Error(`MCP server ${serverName} is not connected`)
      }
      const { client } = server
      remoteServerName = serverName
      remoteClient = client

      const result = (await client.callTool(
        {
          name: toolName,
          arguments: parsedArgs,
        },
        undefined,
        {
          signal: compositeSignal,
        },
      )) as McpToolCallResult

      if (result.content.length === 0) {
        throw new Error('Tool call returned no content')
      }
      if (result.content[0].type !== 'text') {
        throw new Error(
          `Tool result with content type ${result.content[0].type} is not currently supported.`,
        )
      }
      if (result.isError) {
        return {
          status: ToolCallResponseStatus.Error,
          error: result.content[0].text,
        }
      }
      return {
        status: ToolCallResponseStatus.Success,
        data: {
          type: 'text',
          text: result.content[0].text,
        },
      }
    } catch (error) {
      // Prefer signal state over error inspection: SDK packages signal-driven
      // cancellation as McpError(-32001 RequestTimeout), which wouldn't match
      // a name-based `AbortError` check.
      if (compositeSignal.aborted) {
        return {
          status: ToolCallResponseStatus.Aborted,
        }
      }

      // Self-heal fallback: if the SDK reported the transport is closed,
      // schedule a reconnect for that server. We still return Error for this
      // call — MCP tools may have side effects, so we don't transparently
      // replay the request.
      // JSON-RPC error code -32000 is broadly reserved for "server error" and
      // can be returned by well-behaved servers, so we additionally require
      // that the client's transport is actually gone (SDK clears it in
      // `_onclose`) before treating this as a connection loss.
      if (
        this.getMcpErrorCode(error) === MCP_CONNECTION_CLOSED_CODE &&
        remoteServerName &&
        remoteClient &&
        remoteClient.transport === undefined
      ) {
        this.handleUnexpectedServerClose(remoteServerName, remoteClient)
      }

      // Handle other errors
      return {
        status: ToolCallResponseStatus.Error,
        error:
          error instanceof Error ? error.message : 'Unknown error occurred',
      }
    } finally {
      if (id !== undefined) {
        this.activeToolCalls.delete(id)
      }
    }
  }

  public abortToolCall(id: string): boolean {
    const toolAbortController = this.activeToolCalls.get(id)
    if (toolAbortController) {
      toolAbortController.abort()
      this.activeToolCalls.delete(id)
      return true
    }
    return false
  }

  // Mark a client as intentionally closed before calling close(), so the
  // onclose-driven self-heal path skips reconnect for our own teardown.
  private closeClient(client: McpClient): Promise<void> {
    this.intentionalClientCloses.add(client)
    return client.close()
  }

  // Extract a numeric JSON-RPC / MCP error code without importing SDK runtime
  // enums, so this stays robust across SDK versions.
  private getMcpErrorCode(error: unknown): number | undefined {
    if (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      typeof (error as { code: unknown }).code === 'number'
    ) {
      return (error as { code: number }).code
    }
    return undefined
  }

  // Called when an MCP client unexpectedly disconnects (e.g. stdio server
  // crashed or closed its end). Idempotent and guards against stale clients,
  // races with settings changes, and unbounded reconnect loops.
  private handleUnexpectedServerClose(name: string, client: McpClient): void {
    if (this.intentionalClientCloses.has(client)) {
      return
    }
    // Treat this client as drained from now on — guards against double-firing
    // and against the same client being targeted by the callTool fallback.
    this.intentionalClientCloses.add(client)

    const current = this.servers.find((s) => s.name === name)
    if (
      !current ||
      current.status !== McpServerStatus.Connected ||
      current.client !== client ||
      !current.config.enabled
    ) {
      return
    }

    const now = Date.now()
    const record = this.reconnectAttempts.get(name)
    if (record && now - record.windowStart < RECONNECT_WINDOW_MS) {
      if (record.count >= RECONNECT_MAX_ATTEMPTS) {
        console.warn(
          `[YOLO] MCP server "${name}" disconnected ${record.count} times within ${Math.round((now - record.windowStart) / 1000)}s — giving up on auto-reconnect.`,
        )
        this.updateServers((prev) =>
          prev.map((s) =>
            s.name === name
              ? {
                  name,
                  config: current.config,
                  status: McpServerStatus.Error,
                  error: new Error(
                    `MCP server "${name}" disconnected repeatedly. Disable and re-enable it in settings to retry.`,
                  ),
                }
              : s,
          ),
        )
        return
      }
      record.count += 1
    } else {
      this.reconnectAttempts.set(name, { count: 1, windowStart: now })
    }

    // Supersede any in-flight connection attempt for this server.
    this.connectionAborts.get(name)?.abort()
    const controller = new AbortController()
    this.connectionAborts.set(name, controller)

    this.updateServers((prev) =>
      prev.map((s) =>
        s.name === name
          ? {
              name,
              config: current.config,
              status: McpServerStatus.Connecting,
            }
          : s,
      ),
    )

    void (async () => {
      try {
        const reconnected = await this.connectServer(
          current.config,
          controller.signal,
        )

        if (controller.signal.aborted) {
          if (reconnected.status === McpServerStatus.Connected) {
            void this.closeClient(reconnected.client).catch(() => {
              /* best-effort teardown of orphan client */
            })
          }
          return
        }

        if (this.connectionAborts.get(name) === controller) {
          this.connectionAborts.delete(name)
        }

        // Settings may have toggled this server off mid-reconnect.
        const latest = this.servers.find((s) => s.name === name)
        if (!latest || !latest.config.enabled) {
          if (reconnected.status === McpServerStatus.Connected) {
            void this.closeClient(reconnected.client).catch(() => {
              /* best-effort teardown of orphan client */
            })
          }
          return
        }

        this.updateServers((prev) =>
          prev.map((s) => (s.name === name ? reconnected : s)),
        )
      } catch (error) {
        // `connectServer` normally swallows transport errors into an Error
        // state, but dynamic imports / diagnostics construction can still
        // throw. Without this catch the promise becomes an unhandled
        // rejection and the server stays stuck in Connecting.
        console.error(
          `[YOLO] MCP server "${name}" auto-reconnect crashed:`,
          error,
        )
        if (this.connectionAborts.get(name) === controller) {
          this.connectionAborts.delete(name)
        }
        if (controller.signal.aborted) {
          return
        }
        this.updateServers((prev) =>
          prev.map((s) =>
            s.name === name
              ? {
                  name,
                  config: current.config,
                  status: McpServerStatus.Error,
                  error:
                    error instanceof Error ? error : new Error(String(error)),
                }
              : s,
          ),
        )
      }
    })()
  }
}
