# Visual sandbox kit

`visualize.css` and `runtime.js` are adapted from OpenAI Codex
(<https://github.com/openai/codex>), files
`codex-rs/tui/assets/inline_visualization/visualize.css` and
`codex-rs/tui/assets/inline_visualization/visualize.html` at commit
`0ffae14a4316d67eae25a0539e72345d0ece7118`, licensed under the Apache License,
Version 2.0 (`LICENSE-APACHE-2.0.txt` in this directory).

Upstream NOTICE:

> OpenAI Codex
> Copyright 2025 OpenAI

Changes made for YOLO:

- `visualize.css`: removed the rules that restyle native controls (`.btn`,
  `.form-*`) and the design-variant carousel (`.viz-carousel`, `.viz-tile`);
  `#widget` stacks its direct children 12px apart instead of resetting their
  margins, padding, borders and backgrounds.
- `runtime.js`: the tooltip and tab scripts from `visualize.html`, with element
  ids renamed from `codex-visualization-*` to `yolo-visual-*`; the carousel
  script and the Lucide loader are not included.
- `host.css` is YOLO's own and not derived from Codex.

The bundled libraries keep their own licenses: D3 7.9.0 (ISC) and Floating UI
Core and DOM (MIT), whose license texts ship inside their npm packages.
