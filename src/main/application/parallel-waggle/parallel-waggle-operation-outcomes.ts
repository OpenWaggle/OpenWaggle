/** The outcomes of the Parallel Waggle operations (v1.1, ADR 0106): a refusal, or a group command's answer. */
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import type { SessionId } from '@shared/types/brand'
import type {
  ParallelWaggleOutcome,
  ParallelWaggleRefusalCode,
} from '@shared/types/parallel-waggle'
import type {
  ParallelWaggleOperationOutcome,
  ParallelWaggleRejectedOutcome,
} from '@shared/types/parallel-waggle-operations'
import type { ParallelWaggleRefusal } from './parallel-waggle-operation-authorization'

export function rejection(code: ParallelWaggleRefusalCode, message: string) {
  return {
    effect: 'rejected',
    ...sessionHostRefusal(code),
    message,
  } as const satisfies ParallelWaggleRejectedOutcome
}

export function rejectionOf(refusal: ParallelWaggleRefusal) {
  return {
    effect: 'rejected',
    ...sessionHostRefusal(refusal.code),
    message: refusal.message,
  } as const satisfies ParallelWaggleRejectedOutcome
}

/** Whether a refused group command or an applied one: the group command's answer, as an outcome. */
export function changed(outcome: ParallelWaggleOutcome, exceptSessionId?: SessionId) {
  if (outcome.status === 'refused') return rejection(outcome.code, outcome.message)
  const created = new Set(outcome.createdMemberIds)
  return {
    effect: 'changed',
    group: outcome.group,
    createdSessionIds: (outcome.group?.members ?? [])
      .filter((member) => created.has(member.id) && member.sessionId !== exceptSessionId)
      .map((member) => member.sessionId),
  } as const satisfies ParallelWaggleOperationOutcome
}

export function started(outcome: ParallelWaggleOutcome, joined?: SessionId) {
  const result = changed(outcome, joined)
  if (result.effect === 'rejected') return result
  if (result.group === null) {
    return rejection('group-not-active', 'The group ended as soon as it started.')
  }
  return {
    effect: 'started',
    groupId: result.group.id,
    group: result.group,
    createdSessionIds: result.createdSessionIds,
    ...(joined === undefined ? {} : { joinedSessionId: joined }),
  } as const satisfies ParallelWaggleOperationOutcome
}

export function noGroup() {
  return rejection('group-not-found', 'No such Parallel Waggle group.')
}
