import type { ProviderInfo } from '@shared/types/llm'
import { usePreferencesStore } from '@/features/settings/state'
import { buildModelOptionGroups } from './model-option-groups'

interface ModelOptgroupsProps {
  readonly providerModels: readonly ProviderInfo[]
  /** The control's current choices, offered even when they are not enabled models. */
  readonly current: readonly string[]
}

/** A model select's options: the enabled models by provider, plus the current choices. */
export function ModelOptgroups({ providerModels, current }: ModelOptgroupsProps) {
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)
  return buildModelOptionGroups(enabledModels, providerModels, current).map((group) => (
    <optgroup key={group.label} label={group.label}>
      {group.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </optgroup>
  ))
}
