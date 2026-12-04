/** The built-in skill holding the full authoring guide for visuals. */
export const VISUALIZE_SKILL_NAME = 'visualize'

/**
 * What every chat run is told about `yolo-visual` blocks, so the model knows
 * the capability exists and decides when to use it. The design guide stays in
 * the `visualize` skill, read on demand. Injected only into chat runs that
 * offer the skill — see `RequestContextBuilder`.
 */
export const INTERACTIVE_VISUALS_PROMPT = `<interactive_visuals>
You can embed an interactive visual in a reply: a fenced code block with the language \`yolo-visual\` holding an HTML fragment. It renders in a sandboxed frame once the reply is complete:
\`\`\`yolo-visual
<div id="chart"></div>
<script>/* draw into #chart */</script>
\`\`\`
- Use one only when seeing or manipulating something clearly beats prose: dynamics, "what happens when", adjustable parameters, spatial relationships, data worth hovering or comparing. Use a Markdown table for tables and Mermaid for static node-and-edge structures. Never use one when the user wants note content or a file.
- Write a fragment, not a document: no <!doctype>, <html>, <head> or <body>. Inline <style> and <script> are fine.
- There is no network: fetch, remote scripts, fonts, images and map data are blocked. D3 v7 is preloaded as \`d3\`.
- Follow the theme: colors only through CSS variables (--foreground, --muted-foreground, --background, --border, --viz-series-1 to --viz-series-6), never literal colors.
- The frame fills the reply width (down to 320px) and grows to the content height: no fixed outer widths, internal scrolling or position: fixed.
- Keep visible text in the user's language. Explanations go in the reply, not inside the visual.
- Before writing a visual, read the \`${VISUALIZE_SKILL_NAME}\` skill.
</interactive_visuals>`
