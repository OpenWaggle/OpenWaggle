import { SessionId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { SessionCapability } from '@shared/types/session-capability'
import { Calls, MODEL_A, MODEL_B } from './parallel-waggle-operations.test-support'

export const APP = '/projects/app'
export const OTHER = '/projects/other'
export const SOURCE = SessionId('source-1')
export const MODELS = [{ model: MODEL_A }, { model: MODEL_B }] as const
export const LAUNCH = [
  'sessions:create',
  'sessions:start',
] as const satisfies readonly SessionCapability[]

/** A world where the group's two members work in `first` and `second`. */
export function groupIn(first: string, second = first) {
  const calls = new Calls()
  calls.sessions.set('session-0', first)
  calls.sessions.set('session-1', second)
  return calls
}

/** A caller reaching every project, as a catalog-wide profile or Queen would. */
export function catalogWide(
  capabilities: readonly SessionCapability[],
  callerId = 'profile:ci',
  authorizationCeiling: 'yolo' | 'ask-for-approval' = 'yolo',
) {
  return {
    callerId,
    profileAuthority: {
      profileId: 'ci',
      profileName: 'ci',
      capabilities,
      scope: { all: true },
      authorizationCeiling,
    },
  } as const satisfies LocalSessionCallerIdentity
}
