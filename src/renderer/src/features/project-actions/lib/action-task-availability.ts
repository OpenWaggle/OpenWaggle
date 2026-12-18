import type {
  ActionInvocation,
  ProjectTaskDiscovery,
  ProjectTaskReference,
} from '@shared/types/action-definitions'
import { ACTION_DEFINITION_LIMITS } from '@shared/types/action-definitions'
import { describeProjectTaskRefusal } from '@shared/utils/project-task-refusal'
import { sameTaskReference } from './action-panel-scripts'

export function actionTaskUnavailable(
  invocation: ActionInvocation,
  discovery: ProjectTaskDiscovery | undefined,
) {
  if (invocation.type !== 'task' || !discovery) return undefined
  const task = findDiscoveredTask(invocation.task, discovery)
  if (task) return task.unavailableReason
  const refusal = findTaskRefusal(invocation.task, discovery)
  if (refusal) return describeProjectTaskRefusal(refusal)
  // A capped or diagnostic-bearing result cannot prove that the saved task was removed.
  if (
    discovery.tasks.length >= ACTION_DEFINITION_LIMITS.DISCOVERED_TASKS ||
    discovery.diagnostics.length
  ) {
    return undefined
  }
  return 'This saved task is no longer available in the workspace.'
}

export function findDiscoveredTask(
  reference: ProjectTaskReference,
  discovery: ProjectTaskDiscovery | undefined,
) {
  return discovery?.tasks.find(({ reference: candidate }) =>
    sameTaskReference(candidate, reference),
  )
}

/** Why discovery left this saved task out on purpose, when it did. */
export function findTaskRefusal(
  reference: ProjectTaskReference,
  discovery: ProjectTaskDiscovery | undefined,
) {
  return discovery?.refused?.find((refused) => sameTaskReference(refused.reference, reference))
    ?.refusal
}
