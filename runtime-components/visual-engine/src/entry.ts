// The sandbox a model-written `yolo-visual` fragment runs in. The host loads
// the document built here as the srcdoc of an
// `<iframe sandbox="allow-scripts">`: an opaque origin with no access to the
// host window, and a CSP with no network.

import d3Source from 'virtual:visual-engine/d3'
import floatingUiCoreSource from 'virtual:visual-engine/floating-ui-core'
import floatingUiDomSource from 'virtual:visual-engine/floating-ui-dom'
import hostCss from 'virtual:visual-engine/host-css'
import kitCss from 'virtual:visual-engine/kit-css'
import kitRuntime from 'virtual:visual-engine/kit-runtime'

import type {
  VisualEngineComponentApi,
  VisualSandboxTheme,
} from '../../../src/core/runtime-components/contracts'

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
].join('; ')

const THEME_STYLE_ID = 'yolo-visual-theme'

// The host injects D3 only into fragments whose script mentions it: most
// visuals are plain SVG and need not parse 280 KB.
const usesD3 = (fragment: string): boolean => /\bd3\s*[.(]/.test(fragment)

const inlineScript = (source: string): string =>
  `<script>${source.replace(/<\/script/gi, '<\\/script')}</script>`

// The same rules the frame applies to theme updates (see FRAME_BRIDGE): only
// custom properties, and no value that could close the declaration block.
const VARIABLE_NAME = /^--[a-z0-9-]+$/
const UNSAFE_VALUE = /[<>{};]/

function themeCss(theme: VisualSandboxTheme): string {
  const declarations = Object.entries(theme.variables)
    .filter(
      ([name, value]) => VARIABLE_NAME.test(name) && !UNSAFE_VALUE.test(value),
    )
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ')
  const scheme = theme.scheme === 'dark' ? 'dark' : 'light'
  return `:root { color-scheme: ${scheme}; ${declarations} accent-color: var(--primary); }`
}

// Runs before the fragment: reports the content height to the host and
// applies theme updates the host posts.
const FRAME_BRIDGE = `(() => {
  const post = (data) => parent.postMessage({ source: 'yolo-visual', ...data }, '*');
  // Measured once per frame, after the fragment's own layout work in that
  // frame, so transient sizes (before a script has drawn) are never reported.
  let lastHeight = -1;
  let scheduled = false;
  const report = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (!document.body) return;
      const height = Math.ceil(document.body.getBoundingClientRect().height);
      if (height === lastHeight) return;
      lastHeight = height;
      post({ type: 'height', height });
    });
  };
  addEventListener('DOMContentLoaded', () => {
    new ResizeObserver(report).observe(document.body);
    report();
  });
  addEventListener('load', report);
  const NAME = ${VARIABLE_NAME.toString()};
  const UNSAFE = ${UNSAFE_VALUE.toString()};
  // No check on event.source: the host's scripts all run in Obsidian's main
  // window, so in a popout the sender is not this frame's parent. Nothing is
  // lost by that — a theme message only restyles this document, which the
  // fragment could do itself anyway.
  addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.source !== 'yolo-visual-host' || data.type !== 'theme') return;
    const theme = data.theme || {};
    const declarations = Object.entries(theme.variables || {})
      .filter(([name, value]) => NAME.test(name) && typeof value === 'string' && !UNSAFE.test(value))
      .map(([name, value]) => name + ': ' + value + ';')
      .join(' ');
    const scheme = theme.scheme === 'dark' ? 'dark' : 'light';
    const style = document.getElementById('${THEME_STYLE_ID}');
    if (style) style.textContent = ':root { color-scheme: ' + scheme + '; ' + declarations + ' accent-color: var(--primary); }';
  });
})();`

function buildDocument(fragment: string, theme: VisualSandboxTheme): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<style>${kitCss}</style>
<style>${hostCss}</style>
<style id="${THEME_STYLE_ID}">${themeCss(theme)}</style>
${inlineScript(FRAME_BRIDGE)}
${usesD3(fragment) ? inlineScript(d3Source) : ''}
</head><body><div id="widget">
${fragment}
</div>
${inlineScript(floatingUiCoreSource)}
${inlineScript(floatingUiDomSource)}
${inlineScript(kitRuntime)}
</body></html>`
}

globalThis.__yolo_register_runtime_component__({
  id: 'visual-engine',
  create(): VisualEngineComponentApi {
    return Object.freeze({ buildDocument })
  },
})
