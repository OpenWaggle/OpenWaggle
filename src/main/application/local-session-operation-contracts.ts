import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import { executeParallelWaggleOperation } from './parallel-waggle/parallel-waggle-operations'
import { executeScheduledTasksRequest } from './scheduled-task-commands'

type OperationContractPayload = Extract<
  LocalSessionCommandPayload,
  { readonly contract: 'scheduled-tasks-v1' | 'parallel-waggle-v1' }
>

/** Whether a payload is one of the contracts that authorize each of their operations themselves. */
export function isOperationContractPayload(
  payload: LocalSessionCommandPayload,
): payload is OperationContractPayload {
  return payload.contract === 'scheduled-tasks-v1' || payload.contract === 'parallel-waggle-v1'
}

/**
 * Runs a Scheduled tasks or Parallel Waggle request. Both authorize every operation against the
 * caller's capabilities and scope themselves, so the generic capability check does not run first.
 */
export function executeOperationContract(
  input: {
    readonly caller: LocalSessionCallerIdentity
    readonly payload: OperationContractPayload
  },
  /** Aborts when the connection that sent the request goes away. */
  signal?: AbortSignal,
) {
  const { caller, payload } = input
  if (payload.contract === 'scheduled-tasks-v1') {
    return Effect.map(
      executeScheduledTasksRequest({ caller, request: payload.request }),
      (response) => ({ contract: 'scheduled-tasks-v1', response }) as const,
    )
  }
  return Effect.map(
    executeParallelWaggleOperation({ caller, request: payload.request }, signal),
    (response) => ({ contract: 'parallel-waggle-v1', response }) as const,
  )
}
