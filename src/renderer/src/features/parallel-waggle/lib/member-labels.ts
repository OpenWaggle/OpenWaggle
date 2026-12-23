import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SupportedModelId } from '@shared/types/brand'
import { isFusion, orderedMembers } from './parallel-waggle-groups'

/**
 * The label each member shows in the sidebar and the switcher: its model's name, "Fused · name"
 * for a Fusion, and a number after the name when the group holds the same model more than once.
 */
export function memberLabels(
  group: ParallelWaggleGroupSummary,
  nameOf: (model: SupportedModelId) => string,
) {
  const members = orderedMembers(group)
  const totals = new Map<string, number>()
  const key = (member: (typeof members)[number]) => `${member.role}:${member.model}`
  for (const member of members) totals.set(key(member), (totals.get(key(member)) ?? 0) + 1)
  const seen = new Map<string, number>()
  const labels = new Map<string, string>()
  for (const member of members) {
    const position = (seen.get(key(member)) ?? 0) + 1
    seen.set(key(member), position)
    const name = nameOf(member.model)
    const numbered = (totals.get(key(member)) ?? 1) > 1 ? `${name} ${String(position)}` : name
    labels.set(member.id, isFusion(member) ? `Fused · ${numbered}` : numbered)
  }
  return labels
}
