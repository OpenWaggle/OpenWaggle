import type { SupportedModelId } from '@shared/types/llm'
import { generateDisplayName } from '@shared/types/llm'
import { isInheritedWaggleModelBinding, type WaggleAgentSlot } from '@shared/types/waggle'

/**
 * The model name shown for a Waggle agent. An agent that uses the Session's model shows the model
 * it inherits, as the preset editor's model selector does, never the `$inherit` binding itself.
 */
export function waggleAgentModelLabel(
  agent: Pick<WaggleAgentSlot, 'model'>,
  inheritedModel: SupportedModelId | undefined,
) {
  if (!isInheritedWaggleModelBinding(agent.model)) return generateDisplayName(agent.model)
  return inheritedModel?.trim() ? generateDisplayName(inheritedModel) : 'Select model'
}
