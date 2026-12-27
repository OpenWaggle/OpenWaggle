import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const logger = createRendererLogger('settings')

const LABEL = 'Resume runs when a usage limit resets'

/**
 * The person's standing answer to a Usage-limit pause (#735, ADR 0092): at a provider usage
 * limit's reset, the Run tries again on the same model by itself. Only the person turns it on, here.
 */
export function UsageLimitResumeSetting() {
  const enabled = usePreferencesStore((state) => state.settings.resumeAtUsageLimitReset)
  const setEnabled = usePreferencesStore((state) => state.setResumeAtUsageLimitReset)
  const [saving, setSaving] = useState(false)
  const descriptionId = 'usage-limit-resume-description'

  const change = (next: boolean) => {
    if (saving) return
    setSaving(true)
    void setEnabled(next)
      .catch((error: unknown) => {
        logger.warn('Failed to update the usage-limit resume', { error: String(error) })
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Usage limits</h3>
      <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-text-primary">{LABEL}</div>
          <div className="mt-0.5 text-xs text-text-tertiary" id={descriptionId}>
            A paused run tries again on the same model when the provider's limit resets. Runs out of
            credits always wait for you, and OpenWaggle must be running at the reset.
          </div>
        </div>
        <ToggleSwitch
          label={LABEL}
          checked={enabled}
          describedBy={descriptionId}
          disabled={saving}
          focusableWhenDisabled
          onCheckedChange={change}
        />
      </div>
    </div>
  )
}
