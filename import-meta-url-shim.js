/**
 * Shim for import.meta.url compatibility in CommonJS environment.
 *
 * Provides module URL resolution for 'pglite' dependency which uses
 * ESM-specific import.meta.url while being bundled as CommonJS.
 */

const documentScriptUrl = () =>
  (document.currentScript && document.currentScript.src) ||
  new URL('main.js', document.baseURI).href

// Obsidian's desktop mobile emulation keeps Electron's `process` and
// `__filename` but refuses Node packages, as a real phone has none; resolve
// the way a phone does then, or the plugin fails to load under emulation.
const electronFileUrl = () => {
  try {
    return require('url').pathToFileURL(__filename).href
  } catch {
    return documentScriptUrl()
  }
}

const import_meta_url =
  typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope
    ? 'https://pglite-worker.local/worker.js'
    : typeof process !== 'undefined' &&
        Boolean(process.versions && process.versions.electron) &&
        typeof __filename === 'string'
      ? electronFileUrl()
      : typeof document !== 'undefined'
        ? documentScriptUrl()
        : require('url').pathToFileURL(__filename).href

var _scriptName = import_meta_url

export { import_meta_url }
