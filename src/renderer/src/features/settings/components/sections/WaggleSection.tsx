import { usePreferences, useProviders } from '@/features/settings/hooks/useSettings'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { ParallelWaggleSection } from './waggle/ParallelWaggleSection'
import { SequentialWaggleSection } from './waggle/SequentialWaggleSection'

/**
 * The Waggle Mode page: Sequential Waggle (Pairs, and the editor of the selected one) and
 * Parallel Waggle (Lineups, and "Running and fusing") on one scrolling page. Changes save as they
 * are made. The page is a Sidebar page (ADR 0093).
 */
export function WaggleSection() {
  const { settings } = usePreferences()
  const { providerModels } = useProviders()

  return (
    <SettingsSectionContainer>
      <div className="mx-auto flex max-w-220 flex-col gap-9">
        <div>
          <h1 className="m-0 text-xl font-semibold tracking-tight text-text-primary">
            Waggle Mode
          </h1>
          <p className="mt-1.5 max-w-xl text-sm text-text-tertiary">
            Send one message to more than one model. Pick the mode from the model picker in the
            composer.
          </p>
        </div>
        <SequentialWaggleSection settings={settings} providerModels={providerModels} />
        <div className="h-px bg-border" />
        <ParallelWaggleSection settings={settings} providerModels={providerModels} />
      </div>
    </SettingsSectionContainer>
  )
}
