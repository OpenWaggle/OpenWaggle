import type { Message } from '@shared/types/agent'
import type { SessionId, SupportedModelId } from '@shared/types/brand'
import { Context, type Effect } from 'effect'
import type { AgentKernelRunInput } from './agent-kernel-service'

/**
 * What an agent-requested Waggle inherits from the classic Run that requested it: its authorization
 * mode and caller, instructions, and allowlists. Without them the Waggle ran under the Session's own
 * mode, so an ask-for-approval caller's classic Run could hand off to a yolo Waggle. It also takes
 * the Worker updates still pending once the classic Run ends: one the classic Run's final turn put
 * on the branch is acknowledged when the Waggle's first model request sees it.
 */
export type RequestedWaggleAuthority = Pick<
  AgentKernelRunInput,
  | 'runAuthorizationOverride'
  | 'authorityCallerId'
  | 'agentInstructions'
  | 'sessionIdentityContext'
  | 'runIdentityContext'
  | 'toolAllowlist'
  | 'skillAllowlist'
  | 'mcpServerAllowlist'
  | 'sessionCapabilities'
  | 'modelMultiAgentEnabled'
  | 'orchestrationUpdates'
  | 'onOrchestrationUpdatesDelivered'
> & {
  /** The Session's Agent definition says `memory: false`: the Waggle gets no notes (#622). */
  readonly agentMemoryOff?: true
}

export interface AgentRequestedWaggleServiceShape {
  readonly runIfRequested: (input: {
    readonly sessionId: SessionId
    readonly runId: string
    readonly messages: readonly Message[]
    readonly model: SupportedModelId
    readonly controller: AbortController
    readonly authority?: Partial<RequestedWaggleAuthority>
  }) => Effect.Effect<boolean, Error>
}

export class AgentRequestedWaggleService extends Context.Service<
  AgentRequestedWaggleService,
  AgentRequestedWaggleServiceShape
>()('@openwaggle/AgentRequestedWaggleService') {}
