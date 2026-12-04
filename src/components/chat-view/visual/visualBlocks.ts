/**
 * The language tag of a fenced block whose content is an interactive visual —
 * an HTML fragment the chat renders in a sandboxed frame instead of as code.
 */
export const VISUAL_BLOCK_LANGUAGE = 'yolo-visual'

export type AssistantTextSegment =
  | Readonly<{ type: 'markdown'; content: string }>
  | Readonly<{
      type: 'visual'
      source: string
      /** False while the closing fence has not arrived (or never did). */
      closed: boolean
    }>

/** Cheap pre-check: whether the text may hold a visual block at all. */
export const mayContainVisualBlock = (text: string): boolean =>
  text.includes(VISUAL_BLOCK_LANGUAGE)

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^`]*)$/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

/**
 * Split assistant Markdown into ordinary Markdown and `yolo-visual` blocks,
 * following CommonMark's fence rules: a `yolo-visual` fence nested inside
 * another fenced block stays code, and a block closes only on a fence of the
 * same character at least as long as the one that opened it.
 */
export function splitVisualBlocks(text: string): AssistantTextSegment[] {
  if (!mayContainVisualBlock(text)) {
    return [{ type: 'markdown', content: text }]
  }

  const segments: AssistantTextSegment[] = []
  const lines = text.split('\n')
  let markdownStart = 0
  // An open fence: its character, its length, and where a visual's body began.
  let fence: {
    char: string
    length: number
    visualStart: number | null
  } | null = null

  const pushMarkdown = (end: number) => {
    const content = lines.slice(markdownStart, end).join('\n')
    if (content.trim().length > 0) {
      segments.push({ type: 'markdown', content })
    }
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (fence) {
      const close = FENCE_CLOSE.exec(line)
      if (
        close &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length
      ) {
        if (fence.visualStart !== null) {
          segments.push({
            type: 'visual',
            source: lines.slice(fence.visualStart, index).join('\n'),
            closed: true,
          })
          markdownStart = index + 1
        }
        fence = null
      }
      continue
    }

    const open = FENCE_OPEN.exec(line)
    if (!open) continue
    const isVisual = open[2].trim().split(/\s+/)[0] === VISUAL_BLOCK_LANGUAGE
    if (isVisual) {
      pushMarkdown(index)
    }
    fence = {
      char: open[1][0],
      length: open[1].length,
      visualStart: isVisual ? index + 1 : null,
    }
  }

  if (fence?.visualStart != null) {
    segments.push({
      type: 'visual',
      source: lines.slice(fence.visualStart).join('\n'),
      closed: false,
    })
  } else {
    pushMarkdown(lines.length)
  }
  return segments
}
