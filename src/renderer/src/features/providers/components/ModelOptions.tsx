import type { SupportedModelId } from '@shared/types/brand'

interface ModelOption {
  readonly id: SupportedModelId
  readonly name: string
  readonly providerName: string
}

/** The `<option>`s of a model `<select>`, grouped by provider. */
export function ModelOptions({ models }: { readonly models: readonly ModelOption[] }) {
  const groups = new Map<string, ModelOption[]>()
  for (const model of models) {
    groups.set(model.providerName, [...(groups.get(model.providerName) ?? []), model])
  }
  return [...groups].map(([providerName, group]) => (
    <optgroup key={providerName} label={providerName}>
      {group.map((model) => (
        <option key={model.id} value={model.id}>
          {model.name}
        </option>
      ))}
    </optgroup>
  ))
}
