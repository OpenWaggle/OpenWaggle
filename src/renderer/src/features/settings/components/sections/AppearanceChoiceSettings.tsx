import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { useId, useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { SegmentedRadioGroup } from '@/shared/ui/SegmentedRadioGroup'
import { useUIStore } from '@/shell/ui-store'

const APPEARANCE_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly { readonly value: AppearanceChoice; readonly label: string }[]

/** What the row says under its label: under System, what the computer shows right now. */
function choiceDescription(choice: AppearanceChoice, shown: string) {
  if (choice !== 'system') return 'Stays the same whatever your computer is set to.'
  const now = shown === 'light' ? 'light' : 'dark'
  return `Follows your computer, which is ${now} right now.`
}

/** Settings > Appearance's System, Light and Dark (ADR 0105): one choice for every window. */
export function AppearanceChoiceSettings() {
  const appearance = usePreferencesStore((state) => state.settings.appearancePreferences.appearance)
  const setAppearanceChoice = usePreferencesStore((state) => state.setAppearanceChoice)
  const showToast = useUIStore((state) => state.showToast)
  const shown = useAppearanceName()
  const [saving, setSaving] = useState(false)
  const descriptionId = useId()

  // A failed save is shown here; the store puts the previous choice back.
  const choose = (choice: AppearanceChoice) => {
    if (saving || choice === appearance) return
    setSaving(true)
    void setAppearanceChoice(choice)
      .catch((error: unknown) => {
        showToast(
          error instanceof Error ? error.message : 'Could not save the appearance.',
          'error',
        )
      })
      .finally(() => setSaving(false))
  }

  return (
    <section className="space-y-3" aria-labelledby="appearance-choice-heading">
      <div>
        <h3 id="appearance-choice-heading" className="text-base font-semibold text-text-primary">
          Light and dark
        </h3>
        <p className="mt-1 text-xs leading-5 text-text-tertiary">
          One choice for every OpenWaggle window, including pop-outs and extension panels.
        </p>
      </div>
      <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-text-primary">Appearance</div>
          <div id={descriptionId} className="mt-0.5 text-xs text-text-tertiary">
            {choiceDescription(appearance, shown)}
          </div>
        </div>
        <SegmentedRadioGroup
          label="Appearance"
          options={APPEARANCE_OPTIONS}
          value={appearance}
          pending={saving}
          describedBy={descriptionId}
          onSelect={choose}
        />
      </div>
    </section>
  )
}
