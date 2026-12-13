import { toWaggleInvocation } from '@shared/schemas/waggle'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { SupportedModelId } from '@shared/types/brand'
import type {
  SessionControlFollowUpInput,
  SessionControlMessageInput,
} from '@shared/types/session-control-run-commands'

/** The message content a Follow-up intent snapshot keeps; never a model or thinking level. */
export function toSessionControlIntentMessage(input: SessionControlFollowUpInput) {
  return {
    text: input.text,
    attachmentIds: input.attachmentIds,
    ...(input.waggle ? { waggle: toWaggleInvocation(input.waggle) } : {}),
    ...(input.visualizationContext ? { visualizationContext: input.visualizationContext } : {}),
  }
}

/** The Session settings a Run-starting command asked for, before any caller ceiling applies. */
export function requestedRunStartSettings(
  input: SessionControlMessageInput,
  runAuthorizationOverride: AgentAuthorizationMode | undefined,
) {
  return {
    ...(input.modelId ? { modelId: SupportedModelId(input.modelId) } : {}),
    ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    ...(runAuthorizationOverride ? { runAuthorizationOverride } : {}),
  }
}
