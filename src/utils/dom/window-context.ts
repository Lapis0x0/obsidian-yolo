export function getNodeDocument(node?: Node | null): Document {
  return node?.ownerDocument ?? document
}

// `Window & typeof globalThis` is what `defaultView` already resolves to, and
// it is the half that matters for popouts: realm-specific constructors and
// globals (`ResizeObserver`, `getComputedStyle`, timers) live on `globalThis`,
// not on the `Window` interface. Narrowing to bare `Window` would push callers
// back onto the main window's globals — the exact bug this module exists to
// prevent.
export function getNodeWindow(node?: Node | null): Window & typeof globalThis {
  return getNodeDocument(node).defaultView ?? window
}

export function getNodeBody(node?: Node | null): HTMLElement {
  return getNodeDocument(node).body
}

/**
 * `value instanceof type` for DOM nodes and UI events, whichever window they
 * belong to. A popout has its own `HTMLElement`, `MouseEvent`, …, while plugin
 * code only ever names the main window's, so the native check is false for
 * everything in a popout. ESLint forbids the native form (`eslint.config.mjs`).
 *
 * Takes an event's `target` as it is: null, windows and anything else that is
 * not a node or a UI event are simply not an instance.
 */
export function isInstanceOf<T>(
  value: unknown,
  type: { new (...args: never[]): T },
): value is T {
  const candidate = value as {
    instanceOf?: (type: unknown) => boolean
  } | null
  return (
    typeof candidate?.instanceOf === 'function' && candidate.instanceOf(type)
  )
}
