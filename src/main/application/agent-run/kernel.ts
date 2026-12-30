import type { AgentSendPayload, HydratedAgentSendPayload } from '@shared/types/agent'
import type { SessionDetail } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import type { AgentKernelRunMemory } from '../../ports/agent-kernel-memory'
import type { AgentKernelUsageLimitPause } from '../../ports/agent-kernel-usage-limit-pause'
import { type AgentKernelRunInput, AgentKernelService } from '../../ports/agent-kernel-service'
import { hydratePayloadAttachments } from '../run-handler-utils'
import type { AgentRunInput } from './types'

interface AgentRunKernelPreflight {
  readonly session: SessionDetail
  readonly compactionThresholdPercent: number
  readonly chatInstructions?: string
  readonly memory?: AgentKernelRunMemory
  readonly usageLimitPause?: AgentKernelUsageLimitPause
  readonly skillToggles?: Record<string, boolean>
  readonly agentDefinitionToggles?: Record<string, boolean>
  readonly enabledOpenWaggleExtensionPackagePaths?: readonly string[]
}

export function hydrateAgentRunPayload(
  payload: AgentSendPayload,
  hydratedAttachments?: HydratedAgentSendPayload['attachments'],
) {
  return Effect.gen(function* () {
    if (
      hydratedAttachments &&
      (hydratedAttachments.length !== payload.attachments.length ||
        hydratedAttachments.some(
          (attachment, index) => attachment.id !== payload.attachments[index]?.id,
        ))
    ) {
      return yield* Effect.fail(
        new Error('Pre-hydrated attachments do not match the authorized payload.'),
      )
    }
    return {
      ...payload,
      attachments:
        hydratedAttachments ??
        (yield* Effect.promise(() => hydratePayloadAttachments(payload.attachments))),
    } satisfies HydratedAgentSendPayload
  })
}

function runOriginContextOptions(input: AgentRunInput) {
  return {
    ...(input.scheduledTask ? { scheduledTask: input.scheduledTask } : {}),
    ...(input.changeRequestWatch ? { changeRequestWatch: input.changeRequestWatch } : {}),
    ...(input.visualizationCheck ? { visualizationCheck: input.visualizationCheck } : {}),
    ...(input.sender ? { sender: input.sender } : {}),
    ...(input.hiveWake ? { hiveWake: input.hiveWake } : {}),
  }
}

function runContextOptions(input: AgentRunInput) {
  return {
    ...(input.runAuthorizationOverride
      ? { runAuthorizationOverride: input.runAuthorizationOverride }
      : {}),
    ...(input.authorityCallerId ? { authorityCallerId: input.authorityCallerId } : {}),
    ...(input.agentInstructions ? { agentInstructions: input.agentInstructions } : {}),
    ...(input.sessionIdentityContext
      ? { sessionIdentityContext: input.sessionIdentityContext }
      : {}),
    ...(input.runIdentityContext ? { runIdentityContext: input.runIdentityContext } : {}),
    ...runOriginContextOptions(input),
    ...runDeliveryContextOptions(input),
    ...(input.toolAllowlist ? { toolAllowlist: input.toolAllowlist } : {}),
    ...(input.skillAllowlist ? { skillAllowlist: input.skillAllowlist } : {}),
    ...(input.mcpServerAllowlist ? { mcpServerAllowlist: input.mcpServerAllowlist } : {}),
    ...(input.sessionCapabilities ? { sessionCapabilities: input.sessionCapabilities } : {}),
    ...(input.modelMultiAgentEnabled !== undefined
      ? { modelMultiAgentEnabled: input.modelMultiAgentEnabled }
      : {}),
  }
}

function runDeliveryContextOptions(input: AgentRunInput) {
  return {
    ...(input.peerAgentReports ? { peerAgentReports: input.peerAgentReports } : {}),
    ...(input.onPeerAgentReportsDelivered
      ? { onPeerAgentReportsDelivered: input.onPeerAgentReportsDelivered }
      : {}),
    ...(input.orchestrationUpdates ? { orchestrationUpdates: input.orchestrationUpdates } : {}),
    ...(input.onOrchestrationUpdatesDelivered
      ? { onOrchestrationUpdatesDelivered: input.onOrchestrationUpdatesDelivered }
      : {}),
    ...(input.delegationSpecificationUpdates
      ? { delegationSpecificationUpdates: input.delegationSpecificationUpdates }
      : {}),
    ...(input.onDelegationSpecificationUpdatesDelivered
      ? {
          onDelegationSpecificationUpdatesDelivered:
            input.onDelegationSpecificationUpdatesDelivered,
        }
      : {}),
  }
}

function preflightOptions(preflight: AgentRunKernelPreflight) {
  return {
    ...(preflight.chatInstructions ? { chatInstructions: preflight.chatInstructions } : {}),
    ...(preflight.memory ? { memory: preflight.memory } : {}),
    ...(preflight.usageLimitPause ? { usageLimitPause: preflight.usageLimitPause } : {}),
    ...(preflight.skillToggles ? { skillToggles: preflight.skillToggles } : {}),
    ...(preflight.agentDefinitionToggles
      ? { agentDefinitionToggles: preflight.agentDefinitionToggles }
      : {}),
    ...(preflight.enabledOpenWaggleExtensionPackagePaths
      ? {
          enabledOpenWaggleExtensionPackagePaths: preflight.enabledOpenWaggleExtensionPackagePaths,
        }
      : {}),
  }
}

export function runAgentKernel(
  input: AgentRunInput,
  payload: HydratedAgentSendPayload,
  preflight: AgentRunKernelPreflight,
) {
  return Effect.gen(function* () {
    const agentKernel = yield* AgentKernelService
    const kernelInput: AgentKernelRunInput = {
      // A Run-only thinking level leaves the Session's own setting as it was.
      session: input.thinkingLevel
        ? { ...preflight.session, executionThinkingLevel: input.thinkingLevel }
        : preflight.session,
      runId: input.runId,
      payload,
      model: input.model,
      ...runContextOptions(input),
      compactionThresholdPercent: preflight.compactionThresholdPercent,
      signal: input.signal,
      onEvent: input.onEvent,
      ...(input.onControlAvailable ? { onControlAvailable: input.onControlAvailable } : {}),
      ...(input.onWorktreeLaunch ? { onWorktreeLaunch: input.onWorktreeLaunch } : {}),
      ...preflightOptions(preflight),
    }
    return yield* agentKernel.run(kernelInput)
  })
}
