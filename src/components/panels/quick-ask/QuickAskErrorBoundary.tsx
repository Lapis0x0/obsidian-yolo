import { AlertCircle, X } from 'lucide-react'
import { Notice } from 'obsidian'
import React from 'react'

import { useLanguage } from '../../../contexts/language-context'
import { getNodeWindow } from '../../../utils/dom/window-context'

type QuickAskErrorBoundaryProps = {
  children: React.ReactNode
  containerRef: React.RefObject<HTMLDivElement>
  onClose: () => void
  onRenderError: () => void
}

type QuickAskErrorBoundaryState = {
  error: Error | null
  componentStack: string
}

/**
 * Keeps the panel on screen when something inside it fails to render. Without
 * it React unmounts the whole root, and the panel vanishes without a word.
 */
export class QuickAskErrorBoundary extends React.Component<
  QuickAskErrorBoundaryProps,
  QuickAskErrorBoundaryState
> {
  state: QuickAskErrorBoundaryState = { error: null, componentStack: '' }

  static getDerivedStateFromError(
    error: unknown,
  ): Partial<QuickAskErrorBoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    const componentStack = info.componentStack ?? ''
    console.error('[YOLO] Quick Ask failed to render:', error, componentStack)
    this.setState({ componentStack })
    this.props.onRenderError()
  }

  render() {
    const { error, componentStack } = this.state
    if (!error) return this.props.children
    return (
      <QuickAskRenderError
        error={error}
        componentStack={componentStack}
        containerRef={this.props.containerRef}
        onClose={this.props.onClose}
      />
    )
  }
}

function QuickAskRenderError({
  error,
  componentStack,
  containerRef,
  onClose,
}: {
  error: Error
  componentStack: string
  containerRef: React.RefObject<HTMLDivElement>
  onClose: () => void
}) {
  const { t } = useLanguage()

  const copyDetails = async (button: HTMLElement) => {
    try {
      await getNodeWindow(button).navigator.clipboard.writeText(
        `${error.stack ?? error.message}\n${componentStack}`,
      )
      new Notice(t('quickAsk.copied', 'Copied to clipboard'))
    } catch (copyError) {
      console.error('[YOLO] Failed to copy Quick Ask error:', copyError)
    }
  }

  return (
    <div className="yolo-quick-ask-panel" ref={containerRef}>
      <div className="yolo-quick-ask-header-actions">
        <button
          type="button"
          className="yolo-quick-ask-header-button"
          onClick={onClose}
          aria-label={t('quickAsk.close', 'Close')}
        >
          <X size={14} />
        </button>
      </div>
      <div className="yolo-quick-ask-render-error" role="alert">
        <div className="yolo-quick-ask-render-error-title">
          <AlertCircle size={14} />
          <span>
            {t('quickAsk.renderErrorTitle', 'Quick Ask failed to display')}
          </span>
        </div>
        <div className="yolo-quick-ask-render-error-message">
          {error.message}
        </div>
        <div className="yolo-quick-ask-render-error-hint">
          {t(
            'quickAsk.renderErrorHint',
            'Messages you have sent are kept in chat history.',
          )}
        </div>
        <button
          type="button"
          onClick={(event) => void copyDetails(event.currentTarget)}
        >
          {t('quickAsk.copyErrorDetails', 'Copy error details')}
        </button>
      </div>
    </div>
  )
}
