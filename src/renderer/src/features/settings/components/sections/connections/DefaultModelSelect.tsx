import type { ProviderInfo } from '@shared/types/llm'
import { Select } from '@/shared/ui/Select'
import { ModelOptgroups } from './ModelOptgroups'

export const NO_DEFAULT = ''
/** The Shared control's value while the file holds a `defaultModel` that is no model reference. */
const INVALID_DEFAULT = 'invalid'

interface ModelSelectProps {
  readonly label: string
  readonly value: string
  readonly providerModels: readonly ProviderInfo[]
  /** Offers "None", which clears the default. */
  readonly clearable?: boolean
  /** The stored value is no model reference: shown as such until a choice replaces it. */
  readonly invalid?: boolean
  readonly onChange: (model: string | null) => void
}

/** The enabled models plus the current value, so the control always shows the real setting. */
export function ModelSelect(props: ModelSelectProps) {
  const { label, value, providerModels, clearable, invalid, onChange } = props
  return (
    <Select
      aria-label={label}
      value={invalid ? INVALID_DEFAULT : value}
      selectSize="xs"
      className="w-full max-w-56"
      onChange={(event) => onChange(event.target.value || null)}
    >
      {invalid ? (
        <option value={INVALID_DEFAULT} disabled>
          Invalid value
        </option>
      ) : null}
      {clearable ? <option value={NO_DEFAULT}>None</option> : null}
      {!clearable && !value ? (
        <option value={NO_DEFAULT} disabled>
          No default set
        </option>
      ) : null}
      <ModelOptgroups providerModels={providerModels} current={[value]} />
    </Select>
  )
}
