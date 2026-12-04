---
name: visualize
description: Authoring guide for `yolo-visual` blocks. Read it before writing one.
mode: lazy
---

# Writing a `yolo-visual` block

The block is dropped into a host page that provides theme variables, a small stylesheet, and D3 v7 whenever your script mentions `d3`. Write the content of one focused visual.

## Environment

- Top-level elements stack 12px apart; there is no wrapper document. Scripts are plain `<script>` tags (no modules). Nothing else loads: no network, no other libraries, no localStorage, alerts, popups or navigation.
- The frame is as wide as the reply (320px and up) and as tall as your content. Size drawings from their container (for example `clientWidth` plus a `ResizeObserver`); no fixed outer widths, `100vh`, internal scroll areas or `position: fixed`.

## Theme

- Colors only from variables, so light and dark both work: text `--foreground` / `--muted-foreground`; surfaces `--background` / `--card` / `--muted`; lines `--border`; data `--viz-series-1` … `--viz-series-6` (`--viz-series-1` for a single measure or the active state). Never hex, `rgb()` or named colors.
- Native controls already follow the theme and its accent color. For canvas or any API that needs a concrete color, read the variable with `getComputedStyle(document.documentElement).getPropertyValue(...)`.

## Host helpers (optional)

- `data-tooltip="…"` on any element, SVG marks included, shows a themed tooltip on hover, focus and tap.
- Tabs: `div.nav.nav-pills[role="tablist"]` holding `button.nav-link[role="tab"]` with `aria-controls` and `aria-selected`; panels are `[role="tabpanel"]`, inactive ones `hidden`. The host switches them.
- Classes: `.card` for a framed summary, `.viz-grid` / `.viz-row` for responsive layout, `.table`, `.text-small`, `.text-muted`, `.tabular-nums`.

## The one thing to get right

The visual must say something while nothing moves. Show a process as a whole — a timeline, steps side by side, a trace — and make any animation an optional play or replay, never the only place the key information appears.
