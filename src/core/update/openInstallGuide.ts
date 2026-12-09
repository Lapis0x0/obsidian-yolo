import type { Language } from '../../i18n'

const INSTALL_GUIDE_URLS: Record<Language, string> = {
  en: 'https://github.com/Lapis0x0/obsidian-yolo#installation-and-updates',
  zh: 'https://github.com/Lapis0x0/obsidian-yolo/blob/main/README_zh-CN.md#安装与更新',
  it: 'https://github.com/Lapis0x0/obsidian-yolo/blob/main/README_it.md#installazione-e-aggiornamenti',
  ar: 'https://github.com/Lapis0x0/obsidian-yolo#installation-and-updates',
}

/**
 * Opens the README's install and update guide. YOLO isn't listed in
 * Obsidian's Community directory, so Obsidian can't update it; when the
 * built-in updater can't run, this is where the user learns how to update.
 */
export function openInstallGuide(language: Language): void {
  window.open(INSTALL_GUIDE_URLS[language])
}
