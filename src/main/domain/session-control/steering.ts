import { matchBy } from '@diegogbrisa/ts-match'
import type { RunId } from '@shared/types/brand'
import type { SessionControlRunState } from './message-aggregate'

export type SteeringRunSnapshot =
  | { readonly state: 'idle' }
  | {
      readonly state: 'active'
      readonly runId: RunId
      readonly acceptsSteering: boolean
    }
  | { readonly state: 'stopping'; readonly runId: RunId }

/** What steering needs of a Session's Run: a starting Run cannot take a steered message yet. */
export function steeringRunSnapshot(run: SessionControlRunState) {
  const snapshot: SteeringRunSnapshot = matchBy(run, 'state')
    .with('idle', () => ({ state: 'idle' }) as const)
    .with('starting', (current) => ({
      state: 'active',
      runId: current.runId,
      acceptsSteering: false,
    }))
    .with('active', (current) => ({
      state: 'active',
      runId: current.runId,
      acceptsSteering: true,
    }))
    .with('stopping', (current) => ({ state: 'stopping', runId: current.runId }))
    .exhaustive()
  return snapshot
}

export interface SteeringMessageInput {
  readonly requestedRunId: RunId
  readonly run: SteeringRunSnapshot
}

export type SteeringMessagePlan =
  | { readonly accepted: true; readonly action: 'append-steering'; readonly runId: RunId }
  | {
      readonly accepted: false
      readonly code: 'run_not_active' | 'run_changed' | 'run_not_steerable'
      readonly currentRunId?: RunId
    }

export function planSteeringMessage(input: SteeringMessageInput) {
  const plan: SteeringMessagePlan = matchBy(input.run, 'state')
    .with('idle', () => ({ accepted: false, code: 'run_not_active' }))
    .with('stopping', (run) => ({
      accepted: false,
      code: run.runId === input.requestedRunId ? 'run_not_steerable' : 'run_changed',
      currentRunId: run.runId,
    }))
    .with('active', (run) => {
      if (run.runId !== input.requestedRunId) {
        return { accepted: false, code: 'run_changed', currentRunId: run.runId }
      }
      if (!run.acceptsSteering) {
        return { accepted: false, code: 'run_not_steerable', currentRunId: run.runId }
      }
      return { accepted: true, action: 'append-steering', runId: run.runId }
    })
    .exhaustive()
  return plan
}
