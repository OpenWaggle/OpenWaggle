import type { AgentKernelRunInput } from '../ports/agent-kernel-service'

/** What both a classic and a Waggle Run hand on to the agent kernel. */
type WaggleKernelExecutionContext = Pick<
  AgentKernelRunInput,
  | 'runAuthorizationOverride'
  | 'authorityCallerId'
  | 'agentInstructions'
  | 'sessionIdentityContext'
  | 'runIdentityContext'
  | 'peerAgentReports'
  | 'onPeerAgentReportsDelivered'
  | 'orchestrationUpdates'
  | 'onOrchestrationUpdatesDelivered'
  | 'delegationSpecificationUpdates'
  | 'onDelegationSpecificationUpdatesDelivered'
  | 'toolAllowlist'
  | 'skillAllowlist'
  | 'mcpServerAllowlist'
  | 'sessionCapabilities'
  | 'modelMultiAgentEnabled'
>

/**
 * The common execution context of classic and Waggle dispatch: what the kernel gets, and whether
 * the Session's Agent definition turned notes off (#622), which decides the Run's Memory before
 * the kernel runs.
 */
export type WaggleExecutionContext = WaggleKernelExecutionContext & {
  readonly agentMemoryOff?: true
}

const WAGGLE_EXECUTION_CONTEXT_KEYS = [
  'runAuthorizationOverride',
  'authorityCallerId',
  'agentInstructions',
  'sessionIdentityContext',
  'runIdentityContext',
  'peerAgentReports',
  'onPeerAgentReportsDelivered',
  'orchestrationUpdates',
  'onOrchestrationUpdatesDelivered',
  'delegationSpecificationUpdates',
  'onDelegationSpecificationUpdatesDelivered',
  'toolAllowlist',
  'skillAllowlist',
  'mcpServerAllowlist',
  'sessionCapabilities',
  'modelMultiAgentEnabled',
] as const satisfies readonly (keyof WaggleKernelExecutionContext)[]

type WaggleExecutionContextDraft = {
  -readonly [Key in keyof WaggleKernelExecutionContext]?: WaggleKernelExecutionContext[Key]
}

function copyDefined<Key extends keyof WaggleKernelExecutionContext>(
  context: WaggleExecutionContextDraft,
  input: Partial<Pick<WaggleKernelExecutionContext, Key>>,
  key: Key,
) {
  const value = input[key]
  if (value !== undefined) context[key] = value
}

/** The kernel's part of the common execution context, for classic and Waggle dispatch alike. */
export function toWaggleKernelExecutionContext(input: Partial<WaggleExecutionContext>) {
  const context: WaggleExecutionContextDraft = {}
  for (const key of WAGGLE_EXECUTION_CONTEXT_KEYS) copyDefined(context, input, key)
  return context
}
