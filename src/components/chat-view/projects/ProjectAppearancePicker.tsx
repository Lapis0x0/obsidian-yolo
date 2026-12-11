import * as Popover from '@radix-ui/react-popover'
import { Pencil } from 'lucide-react'
import { Scope } from 'obsidian'
import { useEffect, useRef, useState } from 'react'

import { useApp } from '../../../contexts/app-context'
import { useLanguage } from '../../../contexts/language-context'
import { ObsidianIcon } from '../../common/ObsidianIcon'
import { YoloPopoverContent } from '../../common/popover'

import {
  PROJECT_COLOR_IDS,
  PROJECT_ICONS,
  isCustomProjectColor,
  projectColorStyle,
  resolveProjectColor,
} from './projectAppearance'

/**
 * 项目的外观：图标和颜色合起来就是项目在侧边栏、窄轨、项目主页里的样子，
 * 所以在同一个入口里改。入口是名字左边的图标块，角上常驻一个铅笔，看得出
 * 能点；点开是图标和颜色同一块面板，选的时候图标块跟着变，选完点外面或按
 * Esc 收起。
 */
export function ProjectAppearancePicker({
  icon,
  color,
  onIconChange,
  onColorChange,
}: {
  icon: string
  color: string
  onIconChange: (icon: string) => void
  onColorChange: (color: string) => void
}) {
  const { t } = useLanguage()
  const app = useApp()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)

  // Esc 走 keymap 并到此为止：只收起面板，不落到下面把整个项目设定关掉
  useEffect(() => {
    if (!open) return
    const scope = new Scope(app.keymap.scope)
    scope.register([], 'Escape', () => {
      setOpen(false)
      return false
    })
    app.keymap.pushScope(scope)
    return () => app.keymap.popScope(scope)
  }, [app, open])

  const label = t('chat.projects.editAppearance', 'Change icon and color')
  const customColor = isCustomProjectColor(color)

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="yolo-project-form-icon"
          aria-label={label}
        >
          <ObsidianIcon name={icon} className="yolo-project-form-icon-glyph" />
          <span className="yolo-project-form-icon-badge" aria-hidden="true">
            <Pencil />
          </span>
        </button>
      </Popover.Trigger>
      <YoloPopoverContent
        anchorRef={triggerRef}
        variant="default"
        align="start"
        sideOffset={8}
        className="yolo-popover-project-appearance"
        // 面板挂在弹窗容器上，不在表单里面，项目色要自己带上
        style={projectColorStyle(color)}
        aria-label={label}
      >
        <span className="yolo-project-appearance-label">
          {t('chat.projects.appearanceIcon', 'Icon')}
        </span>
        <div className="yolo-project-appearance-icons">
          {PROJECT_ICONS.map((item) => (
            <button
              key={item}
              type="button"
              className={`yolo-project-icon-option${item === icon ? ' is-selected' : ''}`}
              aria-pressed={item === icon}
              onClick={() => onIconChange(item)}
            >
              <ObsidianIcon name={item} />
            </button>
          ))}
        </div>
        <div className="yolo-project-appearance-divider" />
        <span className="yolo-project-appearance-label">
          {t('chat.projects.appearanceColor', 'Color')}
        </span>
        <div className="yolo-project-appearance-colors">
          {PROJECT_COLOR_IDS.map((item) => (
            <button
              key={item}
              type="button"
              className={`yolo-project-color-option${item === color ? ' is-selected' : ''}`}
              style={projectColorStyle(item)}
              aria-pressed={item === color}
              aria-label={t(`chat.projects.colors.${item}`, item)}
              onClick={() => onColorChange(item)}
            />
          ))}
          {/* 自选颜色：系统取色器。选过之后这一格显示选中的颜色 */}
          <label
            className={`yolo-project-color-option yolo-project-color-custom${
              customColor ? ' is-selected' : ''
            }`}
            style={customColor ? projectColorStyle(color) : undefined}
            aria-label={t('chat.projects.customColor', 'Custom color')}
          >
            <input
              type="color"
              value={resolveProjectColor(color)}
              onChange={(event) => onColorChange(event.target.value)}
            />
          </label>
        </div>
      </YoloPopoverContent>
    </Popover.Root>
  )
}
