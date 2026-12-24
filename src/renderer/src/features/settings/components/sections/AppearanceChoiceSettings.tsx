import { APPEARANCE_CHOICES, type AppearanceChoice } from '@shared/types/appearance-preferences'
import { usePreferencesStore } from '@/features/settings/state'
import { useAppearanceName } from '@/shared/hooks/useAppearanceName'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'

const CHOICE_LABELS: Record<AppearanceChoice, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
}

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

  // Fired with `void`, so a failed save is shown here; the store puts the previous choice back.
  const choose = (choice: AppearanceChoice) => {
    void setAppearanceChoice(choice).catch((error: unknown) => {
      showToast(error instanceof Error ? error.message : 'Could not save the appearance.', 'error')
    })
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
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-4 py-3">
        <span>
          <span
            id="appearance-choice-label"
            className="block text-xs font-medium text-text-primary"
          >
            Appearance
          </span>
          <span id="appearance-choice-description" className="mt-0.5 block text-xs text-text-muted">
            {choiceDescription(appearance, shown)}
          </span>
        </span>
        <div
          role="group"
          aria-labelledby="appearance-choice-label"
          aria-describedby="appearance-choice-description"
          className="flex shrink-0 rounded-md border border-border bg-bg-secondary p-0.5"
        >
          {APPEARANCE_CHOICES.map((choice) => (
            <Button
              key={choice}
              type="button"
              size="xs"
              variant={appearance === choice ? 'subtle' : 'ghost'}
              aria-pressed={appearance === choice}
              onClick={() => choose(choice)}
            >
              {CHOICE_LABELS[choice]}
            </Button>
          ))}
        </div>
      </div>
    </section>
  )
}
