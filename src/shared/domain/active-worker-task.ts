import type { DelegationState } from '../types/session-collaboration'

/** What a Worker's lineage says about its task. */
interface WorkerTaskFacts {
  /** Retired task-runner lineage, whose recorded state nothing acts on any more. */
  readonly historical?: boolean
  readonly delegationState?: DelegationState | null
}

/**
 * The one rule for an active Worker task: the Worker's Delegation is working or waiting, with a
 * Run going or not. Remove project refuses while one is among the Sessions it deletes: the
 * renderer when the person confirms, and the Session Host again at each deletion.
 */
export function isActiveWorkerTask(worker: WorkerTaskFacts) {
  return (
    worker.historical !== true &&
    (worker.delegationState === 'working' || worker.delegationState === 'waiting')
  )
}
