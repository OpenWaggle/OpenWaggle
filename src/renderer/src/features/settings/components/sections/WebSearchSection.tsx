import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'
import { SettingsSectionContainer } from '../SettingsSectionContainer'
import { useWebSearchSettings } from './web-search/use-web-search-settings'
import { WebSearchAdvanced } from './web-search/WebSearchAdvanced'
import { WebSearchServiceList } from './web-search/WebSearchServiceList'

/**
 * Settings > Web search (ADR 0077): on or off, the service every search uses, and Advanced. A
 * change applies to the next message: each Run reads the setting and the saved keys when it starts.
 */
export function WebSearchSection() {
  const model = useWebSearchSettings()
  const advancedId = useId()
  const [advanced, setAdvanced] = useState(false)
  const { settings } = model
  const off = !settings.enabled
  return (
    <SettingsSectionContainer className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-text-primary">Web search</h3>
          <p className="max-w-prose text-xs leading-5 text-text-tertiary">
            The agent can search the web and read pages, in chats and in project sessions.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-text-secondary">
          <span aria-hidden="true">{off ? 'Off' : 'On'}</span>
          <ToggleSwitch
            checked={settings.enabled}
            label="Web search"
            onCheckedChange={(enabled) => model.update({ ...settings, enabled })}
          />
        </div>
      </div>
      {model.error ? (
        <p role="alert" className="text-xs text-error-text">
          {model.error}
        </p>
      ) : null}

      <fieldset disabled={off} className="min-w-0 space-y-3 disabled:opacity-60">
        <WebSearchServiceList model={model} />
        <p className="text-xs text-text-tertiary">
          Each search sends your question to the service in use. Pages are read on this computer.
        </p>
      </fieldset>

      <fieldset
        disabled={off}
        className="min-w-0 space-y-3 border-t border-border pt-4 disabled:opacity-60"
      >
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={advanced}
          aria-controls={advancedId}
          leftIcon={
            advanced ? (
              <ChevronDown aria-hidden="true" className="size-3.5" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-3.5" />
            )
          }
          onClick={() => setAdvanced(!advanced)}
        >
          Advanced
        </Button>
        <div id={advancedId} hidden={!advanced}>
          {advanced ? <WebSearchAdvanced model={model} /> : null}
        </div>
      </fieldset>
    </SettingsSectionContainer>
  )
}
