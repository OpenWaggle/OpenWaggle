import type { ProviderInfo } from '@shared/types/llm'

export interface ModelOption {
  readonly value: string
  readonly label: string
}

/** A model's display name in the catalog, or its `provider/model` reference when it lacks one. */
export function catalogModelName(providerModels: readonly ProviderInfo[], ref: string) {
  for (const provider of providerModels) {
    const model = provider.models.find((candidate) => candidate.id === ref)
    if (model) return model.name.trim() || model.modelId
  }
  return ref
}

/**
 * The enabled models the catalog has, grouped by provider and labelled by display name, plus the
 * `current` choices, which keep their id when the catalog lacks them so a control always shows the
 * real setting.
 */
export function buildModelOptionGroups(
  enabledModels: readonly string[],
  providerModels: readonly ProviderInfo[],
  current: readonly string[],
) {
  const lookup = new Map<string, { readonly name: string; readonly providerName: string }>()
  for (const provider of providerModels) {
    for (const model of provider.models) {
      lookup.set(model.id, {
        name: model.name.trim() || model.modelId,
        providerName: provider.displayName,
      })
    }
  }

  // Enabled models this catalog lacks belong to another project's catalog.
  const refs = new Set(enabledModels.map((ref) => ref.trim()).filter((ref) => lookup.has(ref)))
  for (const ref of current) if (ref) refs.add(ref)

  const groups = new Map<string, ModelOption[]>()
  for (const ref of refs) {
    const info = lookup.get(ref)
    const groupLabel = info?.providerName ?? 'Other models'
    const options = groups.get(groupLabel) ?? []
    options.push({ value: ref, label: info?.name ?? ref })
    groups.set(groupLabel, options)
  }
  return [...groups].map(([label, options]) => ({ label, options }))
}
