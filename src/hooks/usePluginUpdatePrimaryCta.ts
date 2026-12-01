import { useCallback, useMemo } from 'react'

import { useLanguage } from '../contexts/language-context'
import { openInstallGuide as openInstallGuidePage } from '../core/update/openInstallGuide'

import { usePluginUpdate } from './usePluginUpdate'
import { useUpdateCheck } from './useUpdateCheck'

export type PluginUpdatePrimaryCta = {
  label: string
  disabled: boolean
  onClick: () => void
}

export type UsePluginUpdatePrimaryCtaOptions = {
  onOpenInstallGuide?: () => void
}

export type UsePluginUpdatePrimaryCtaResult = {
  primaryCta: PluginUpdatePrimaryCta
  hasSelfUpdate: boolean
  isSelfUpdateError: boolean
  showInstallGuideFallback: boolean
  releaseUrl: string | null
  latestVersion: string | null
  openInstallGuide: () => void
}

export function usePluginUpdatePrimaryCta(
  options: UsePluginUpdatePrimaryCtaOptions = {},
): UsePluginUpdatePrimaryCtaResult {
  const { onOpenInstallGuide } = options
  const { t, language } = useLanguage()
  const { result } = useUpdateCheck()
  const {
    state: updateState,
    canSelfUpdate,
    startDownload,
    applyUpdate,
  } = usePluginUpdate()

  const hasSelfUpdate =
    canSelfUpdate && Boolean(result?.assets) && Boolean(result?.hasUpdate)

  const latestVersion = result?.latestVersion ?? null
  const releaseUrl = result?.releaseUrl ?? null

  const openInstallGuide = useCallback(() => {
    openInstallGuidePage(language)
    onOpenInstallGuide?.()
  }, [language, onOpenInstallGuide])

  const primaryCta = useMemo((): PluginUpdatePrimaryCta => {
    if (!hasSelfUpdate) {
      return {
        label: t('update.openInstallGuide', 'How to update'),
        disabled: false,
        onClick: openInstallGuide,
      }
    }

    const version = result!.latestVersion
    const isSameVersion =
      updateState.status !== 'idle' && updateState.version === version

    if (updateState.status === 'ready' && isSameVersion) {
      return {
        label: t('update.installAndReload', 'Install and reload'),
        disabled: false,
        onClick: () => {
          applyUpdate()
        },
      }
    }

    if (updateState.status === 'downloading' && isSameVersion) {
      return {
        label: t('update.backgroundDownloading', 'Downloading in background…'),
        disabled: true,
        onClick: () => {},
      }
    }

    if (updateState.status === 'applying' && isSameVersion) {
      return {
        label: t('update.applying', 'Installing…'),
        disabled: true,
        onClick: () => {},
      }
    }

    if (updateState.status === 'error' && isSameVersion) {
      return {
        label: t('update.downloadUpdate', 'Download update'),
        disabled: false,
        onClick: () => {
          startDownload()
        },
      }
    }

    return {
      label: t('update.downloadUpdate', 'Download update'),
      disabled: false,
      onClick: () => {
        startDownload()
      },
    }
  }, [
    applyUpdate,
    hasSelfUpdate,
    openInstallGuide,
    result,
    startDownload,
    t,
    updateState,
  ])

  const isSelfUpdateError =
    hasSelfUpdate &&
    updateState.status === 'error' &&
    updateState.version === (latestVersion ?? '')

  const showInstallGuideFallback = !hasSelfUpdate || isSelfUpdateError

  return {
    primaryCta,
    hasSelfUpdate,
    isSelfUpdateError,
    showInstallGuideFallback,
    releaseUrl,
    latestVersion,
    openInstallGuide,
  }
}
