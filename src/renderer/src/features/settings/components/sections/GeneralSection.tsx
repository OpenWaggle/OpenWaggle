import { PRODUCT_NAME } from '@shared/build-identity-runtime'
import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { REFRESH_ICON_SPIN_CLASS, useRefreshFeedback } from '@/shared/hooks/useRefreshFeedback'
import { useUpdateStatus } from '@/shared/hooks/useUpdateStatus'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { NumberStepper } from '@/shared/ui/NumberStepper'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { AgentToolsSettings } from './AgentToolsSettings'
import { ChatInstructionsSetting } from './ChatInstructionsSetting'
import { CliAvailabilityNotice } from './CliAvailabilityNotice'
import { PiSessionContinuationSetting } from './PiSessionContinuationSetting'
import { SessionHostRestartSetting } from './SessionHostRestartSetting'
import { UpdateChannelSetting } from './UpdateChannelSetting'
import { UsageLimitResumeSetting } from './UsageLimitResumeSetting'
import { UsageStatisticsSetting } from './UsageStatisticsSetting'
import { VoiceLanguageSetting } from './VoiceLanguageSetting'
import { getStatusRow } from './update-status-row'

const logger = createRendererLogger('settings')

const COMPACTION_THRESHOLD_MINIMUM = 1
const COMPACTION_THRESHOLD_MAXIMUM = 100

function useAppVersion() {
  const [version, setVersion] = useState('…')
  useEffect(() => {
    api
      .getAppVersion()
      .then(setVersion)
      .catch((err: unknown) => {
        logger.warn('Failed to load app version', { error: String(err) })
      })
  }, [])
  return version
}

const BROWSER_LINK_TARGET_OPTIONS = [
  { value: 'system', label: 'System browser' },
  { value: 'app', label: 'OpenWaggle' },
] as const

function BrowserLinkTargetSettings() {
  const target = usePreferencesStore((state) => state.settings.browserLinkTarget)
  const setTarget = usePreferencesStore((state) => state.setBrowserLinkTarget)
  const [saving, setSaving] = useState(false)

  const choose = (next: 'system' | 'app') => {
    if (saving || next === target) return
    setSaving(true)
    void setTarget(next)
      .catch((error: unknown) => {
        logger.warn('Failed to update browser link target', { error: String(error) })
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Links</h3>
      <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-text-primary">Open web links in</div>
          <div className="mt-0.5 text-xs text-text-tertiary">
            Terminal links and detected local ports use this destination.
          </div>
        </div>
        <SegmentedRadioGroup
          label="Open web links in"
          options={BROWSER_LINK_TARGET_OPTIONS}
          value={target}
          pending={saving}
          onSelect={choose}
        />
      </div>
    </div>
  )
}

function CompactionThresholdSetting() {
  const compactionThresholdPercent = usePreferencesStore(
    (state) => state.settings.compactionThresholdPercent,
  )
  const setCompactionThresholdPercent = usePreferencesStore(
    (state) => state.setCompactionThresholdPercent,
  )
  const [isPersistingCompactionThreshold, setIsPersistingCompactionThreshold] = useState(false)
  const isPersistingCompactionThresholdRef = useRef(false)

  const updateCompactionThreshold = (percent: number) => {
    if (isPersistingCompactionThresholdRef.current) return
    if (percent === compactionThresholdPercent) return

    isPersistingCompactionThresholdRef.current = true
    setIsPersistingCompactionThreshold(true)
    void setCompactionThresholdPercent(percent)
      .catch(() => undefined)
      .finally(() => {
        isPersistingCompactionThresholdRef.current = false
        setIsPersistingCompactionThreshold(false)
      })
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Context compaction</h3>
      <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
        <div className="flex min-h-14 items-center justify-between gap-3 px-5 py-3">
          <label htmlFor="automatic-compaction-threshold">
            <span className="block text-xs font-medium text-text-primary">
              Automatic compaction threshold
            </span>
            <span className="mt-0.5 block text-xs text-text-tertiary">
              Compact before the next model request when context reaches this percentage.
            </span>
          </label>
          <NumberStepper
            id="automatic-compaction-threshold"
            label="Automatic compaction threshold"
            value={compactionThresholdPercent}
            minimum={COMPACTION_THRESHOLD_MINIMUM}
            maximum={COMPACTION_THRESHOLD_MAXIMUM}
            suffix="%"
            disabled={isPersistingCompactionThreshold}
            onValueChange={updateCompactionThreshold}
          />
        </div>
      </div>
    </div>
  )
}

export function GeneralSection() {
  const version = useAppVersion()
  const status = useUpdateStatus()
  const statusRow = getStatusRow(status)

  const canCheck =
    status.type === 'idle' || status.type === 'not-available' || status.type === 'error'
  const isDownloaded = status.type === 'downloaded'
  const isWaitingForRuns =
    status.type === 'downloaded' && status.waitingForRuns !== undefined && status.waitingForRuns > 0
  const isChecking = status.type === 'checking'
  const { spinning: checkSpinning, trigger: triggerCheckSpin } = useRefreshFeedback(isChecking)

  return (
    <SettingsSectionContainer className="space-y-6">
      <CliAvailabilityNotice />
      <ChatInstructionsSetting />

      <BrowserLinkTargetSettings />

      <VoiceLanguageSetting />

      <CompactionThresholdSetting />
      <UsageLimitResumeSetting />

      <PiSessionContinuationSetting />

      <AgentToolsSettings />

      {/* About & Updates — title outside the card */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold text-text-primary">About & Updates</h3>

        <div className="overflow-hidden rounded-lg border border-border bg-bg-card">
          {/* Row 1 — Version */}
          <div className="flex h-14 items-center justify-between border-b border-border px-5">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium text-text-primary">Version</span>
              <span className="text-xs text-text-tertiary">
                {PRODUCT_NAME} v{version}
              </span>
            </div>
          </div>

          <UpdateChannelSetting />
          <UsageStatisticsSetting />

          {/* Row 2 — Latest version / status */}
          <div className="flex min-h-14 items-center justify-between gap-4 px-5 py-3">
            <div className="flex min-w-0 items-center gap-2">
              {statusRow.dotClass ? (
                <div className={`size-2 shrink-0 rounded-full ${statusRow.dotClass}`} />
              ) : isChecking || status.type === 'installing' ? (
                <Loader2 className="size-3 shrink-0 animate-spin text-text-tertiary" />
              ) : null}
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs font-medium text-text-primary">Latest version</span>
                <span className={`break-words text-xs ${statusRow.subtitleClass}`}>
                  {statusRow.subtitle}
                </span>
              </div>
            </div>
            <div className="shrink-0">
              {canCheck && (
                <Button
                  variant="secondary"
                  size="xs"
                  aria-busy={isChecking}
                  onClick={() => {
                    triggerCheckSpin()
                    api.checkForUpdates().catch((err: unknown) => {
                      logger.warn('Failed to check for updates', { error: String(err) })
                    })
                  }}
                  className="h-7 border-border-light bg-bg-secondary text-text-secondary hover:bg-bg-hover"
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={cn('size-3', checkSpinning && REFRESH_ICON_SPIN_CLASS)}
                  />
                  Check now
                </Button>
              )}
              {isDownloaded && (
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => {
                    const install = isWaitingForRuns ? api.installUpdateNow() : api.installUpdate()
                    install.catch((err: unknown) => {
                      logger.warn('Failed to install update', { error: String(err) })
                    })
                  }}
                  className="h-7 bg-accent-fill text-on-accent hover:bg-accent-fill-dim"
                >
                  <RotateCcw className="size-3" />
                  {isWaitingForRuns ? 'Restart now' : 'Restart to update'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      <SessionHostRestartSetting />
    </SettingsSectionContainer>
  )
}
