import { Check } from 'lucide-react'
import React, { useCallback, useEffect, useRef, useState } from 'react'

import { useLanguage } from '../../../contexts/language-context'
import { Assistant } from '../../../types/assistant.types'
import { renderAssistantIcon } from '../../../utils/assistant-icon'

type AssistantSelectMenuProps = {
  assistants: Assistant[]
  currentAssistantId?: string
  onSelect: (assistant: Assistant) => void
  onClose: () => void
  compact?: boolean
}

export function AssistantSelectMenu({
  assistants,
  currentAssistantId,
  onSelect,
  onClose,
  compact = false,
}: AssistantSelectMenuProps) {
  const { t } = useLanguage()
  const [selectedIndex, setSelectedIndex] = useState(() =>
    Math.max(
      0,
      assistants.findIndex((a) => a.id === currentAssistantId),
    ),
  )

  const listRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<(HTMLDivElement | null)[]>([])

  const totalItems = assistants.length

  // Handle keyboard navigation
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          setSelectedIndex((prev) => (prev + 1) % totalItems)
          break
        case 'ArrowUp':
          event.preventDefault()
          setSelectedIndex((prev) => (prev - 1 + totalItems) % totalItems)
          break
        case 'Enter': {
          event.preventDefault()
          const assistant = assistants[selectedIndex]
          if (assistant) {
            onSelect(assistant)
          }
          break
        }
        case 'Escape':
          event.preventDefault()
          onClose()
          break
      }
    },
    [assistants, onClose, onSelect, selectedIndex, totalItems],
  )

  // Scroll selected item into view
  useEffect(() => {
    const item = itemRefs.current[selectedIndex]
    if (item) {
      item.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  // Focus the list on mount
  useEffect(() => {
    listRef.current?.focus()
  }, [])

  return (
    <div
      className={`yolo-quick-ask-assistant-menu ${compact ? 'compact' : ''}`}
    >
      {!compact && (
        <div className="yolo-quick-ask-assistant-menu-title">
          {t('quickAsk.selectAssistant', 'Select an assistant')}
        </div>
      )}
      <div
        ref={listRef}
        className="yolo-quick-ask-assistant-list"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        role="listbox"
        aria-activedescendant={`assistant-item-${selectedIndex}`}
      >
        {/* Assistant options */}
        {assistants.map((assistant, itemIndex) => {
          const isCurrent = assistant.id === currentAssistantId
          const isSelected = selectedIndex === itemIndex

          return (
            <div
              key={assistant.id}
              ref={(el) => (itemRefs.current[itemIndex] = el)}
              id={`assistant-item-${itemIndex}`}
              className={`yolo-quick-ask-assistant-item ${
                isSelected ? 'selected' : ''
              } ${isCurrent ? 'current' : ''}`}
              onClick={() => onSelect(assistant)}
              onMouseEnter={() => setSelectedIndex(itemIndex)}
              role="option"
              aria-selected={isSelected}
            >
              <div className="yolo-quick-ask-assistant-item-icon">
                {renderAssistantIcon(assistant.icon, 14)}
              </div>
              <div className="yolo-quick-ask-assistant-item-content">
                <div className="yolo-quick-ask-assistant-item-name">
                  {assistant.name}
                </div>
                {!compact && assistant.description && (
                  <div className="yolo-quick-ask-assistant-item-description">
                    {assistant.description}
                  </div>
                )}
              </div>
              {isCurrent && (
                <div className="yolo-quick-ask-assistant-item-check">
                  <Check size={12} />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {!compact && (
        <div className="yolo-quick-ask-assistant-menu-hint">
          {t(
            'quickAsk.navigationHint',
            '↑↓ to navigate, Enter to select, Esc to cancel',
          )}
        </div>
      )}
    </div>
  )
}
