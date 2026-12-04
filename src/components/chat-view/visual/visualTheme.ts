import type { VisualSandboxTheme } from '../../../core/runtime-components/contracts'
import { getNodeBody, getNodeWindow } from '../../../utils/dom/window-context'

/**
 * The theme a visual frame should render in, read from where the frame sits:
 * Obsidian's palette and the chat's type, mapped onto the sandbox kit's
 * inputs. Read from the element (not the main window) so a popout or a themed
 * container reports its own values.
 */
export function readVisualTheme(element: HTMLElement): VisualSandboxTheme {
  const style = getNodeWindow(element).getComputedStyle(element)
  const read = (name: string) => style.getPropertyValue(name).trim()
  const background = read('--background-primary')
  const accent = read('--interactive-accent')

  const variables: Record<string, string> = {
    '--color-background-primary': background,
    '--color-background-secondary': read('--background-secondary'),
    '--color-text-primary': read('--text-normal'),
    '--color-text-secondary': read('--text-muted'),
    '--color-text-info': accent,
    '--color-text-inverse': read('--text-on-accent'),
    '--color-ring-primary': accent,
    '--color-border-secondary': read('--background-modifier-border'),
    '--color-border-primary': read('--background-modifier-border-hover'),
    '--font-sans': read('--font-interface') || style.fontFamily,
    '--font-text-md-size': style.fontSize,
  }
  if (accent && background) {
    variables['--color-background-info'] =
      `color-mix(in srgb, ${accent} 14%, ${background})`
  }

  return {
    scheme: getNodeBody(element).classList.contains('theme-dark')
      ? 'dark'
      : 'light',
    variables: Object.fromEntries(
      Object.entries(variables).filter(([, value]) => value.length > 0),
    ),
  }
}
