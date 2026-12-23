/**
 * Who may run a Parallel Waggle operation (v1.1, ADR 0106). It is authorized like launching a
 * Session: `sessions:create` and `sessions:start`, plus the capability each operation needs on
 * what it touches, checked on the Sessions it reaches (a project for a new group, every member of
 * an existing one). The contract authorizes itself, as Scheduled tasks do, because one operation
 * reaches several Sessions.
 */
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { ParallelWaggleOperationOutcome } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import * as Effect from 'effect/Effect'
import type { ParallelWaggleCommandCaller } from '../../ports/parallel-waggle-service'
import { makesChatForThePerson } from '../../domain/session-control/chat-creation'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import {
  authorizeTargetForCaller,
  type LocalSessionAuthorizationTarget,
  projectAuthorizationTarget,
} from '../local-session-derived-authority'

type ScopeDeniedCode =
  | 'capability_denied'
  | 'target_scope_denied'
  | 'authorization_ceiling_exceeded'

/** A caller the Host's authorization refused: its code, and the sentence that says why. */
export interface ParallelWaggleRefusal {
  readonly code: ScopeDeniedCode
  readonly message: string
}

function refusedBy(code: ScopeDeniedCode) {
  return { code, message: SCOPE_DENIED_MESSAGES[code] } satisfies ParallelWaggleRefusal
}

const SCOPE_DENIED_MESSAGES = {
  capability_denied: 'This caller lacks a capability this Parallel Waggle operation needs.',
  target_scope_denied: 'That project or Session is outside this caller’s reach.',
  authorization_ceiling_exceeded: 'This caller’s authorization ceiling does not allow that.',
} as const

function firstRefusal(
  caller: LocalSessionCallerIdentity,
  targets: readonly LocalSessionAuthorizationTarget[],
  required: readonly SessionCapability[],
) {
  for (const target of targets) {
    const authorization = authorizeTargetForCaller(caller, target, required)
    if (!authorization.authorized) return refusedBy(authorization.code)
  }
  return null
}

/** Refuses when the caller may not start a group in `projectPath` (a project, or `null` for Chats). */
export function refuseUnreachableProject(
  caller: LocalSessionCallerIdentity,
  projectPath: string | null,
  required: readonly SessionCapability[],
) {
  if (projectPath === null) {
    return makesChatForThePerson(caller)
      ? null
      : {
          ...sessionHostRefusal('target_scope_denied'),
          message: 'Only the person starts a group of Chats.',
        }
  }
  return firstRefusal(caller, [projectAuthorizationTarget(projectPath)], required)
}

/** Refuses unless every Session `sessionIds` names is within the caller's reach for `required`. */
export function refuseUnreachableSessions(
  caller: LocalSessionCallerIdentity,
  sessionIds: readonly string[],
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    const repository = yield* SessionAuthorizationTargetRepository
    const targets = yield* Effect.forEach(sessionIds, (sessionId) =>
      repository.resolve(sessionId),
    ).pipe(Effect.catch(() => Effect.succeed(null)))
    return targets === null
      ? refusedBy('target_scope_denied')
      : firstRefusal(caller, targets, required)
  })
}

/** Refuses unless every member of a group is within the caller's reach for `required`. */
export function refuseUnreachableGroup(
  caller: LocalSessionCallerIdentity,
  group: ParallelWaggleGroupSummary,
  required: readonly SessionCapability[],
) {
  return refuseUnreachableSessions(
    caller,
    group.members.map((member) => member.sessionId),
    required,
  )
}

/**
 * What the group service needs of the caller: the Authorization ceiling, capabilities and scope
 * `hive launch` would hand a Session this caller makes (the dispatcher's `callerCapabilities`,
 * `callerAuthorizationCeiling` and `callerAuthorityScope`), so every Session the group makes or
 * messages is held to them. The person has no authority to carry and holds nothing back.
 */
export function commandCaller(caller: LocalSessionCallerIdentity) {
  const authority = caller.profileAuthority
  const held: ParallelWaggleCommandCaller = authority
    ? {
        authorizationCeiling: authority.authorizationCeiling,
        authority: {
          capabilities: [...authority.capabilities],
          scope: caller.baseProfileScope ?? authority.scope,
          ...(caller.workingDirectory ? { workingDirectory: caller.workingDirectory } : {}),
        },
      }
    : {}
  return held
}

/** The group without what only `sessions:read` shows: its prompt and each member's reply. */
function withoutContent(group: ParallelWaggleGroupSummary) {
  const { promptText: _prompt, variants: _variants, ...rest } = group
  const hidden: ParallelWaggleGroupSummary = {
    ...rest,
    promptExcerpt: '',
    members: group.members.map((member) => ({ ...member, replyExcerpt: null })),
  }
  return hidden
}

function hideUnreadable(caller: LocalSessionCallerIdentity, group: ParallelWaggleGroupSummary) {
  return Effect.map(refuseUnreachableGroup(caller, group, ['sessions:read']), (refused) =>
    refused === null ? group : withoutContent(group),
  )
}

/**
 * The outcome with every group summary the caller may not read left without its content. `list`
 * needs only `sessions:discover`, and a mutation only what it changes (organize, message, create
 * and start), but the prompt and the start of a reply are what `sessions:read` shows in Session
 * Control, so they reach a caller that holds it for every member of the group, and no other.
 */
export function hideUnreadableContent(
  caller: LocalSessionCallerIdentity,
  outcome: ParallelWaggleOperationOutcome,
) {
  return Effect.gen(function* () {
    if (outcome.effect === 'listed') {
      const groups = yield* Effect.forEach(outcome.groups, (group) => hideUnreadable(caller, group))
      return { ...outcome, groups } satisfies ParallelWaggleOperationOutcome
    }
    if ((outcome.effect === 'started' || outcome.effect === 'changed') && outcome.group !== null) {
      const group = yield* hideUnreadable(caller, outcome.group)
      return { ...outcome, group } satisfies ParallelWaggleOperationOutcome
    }
    return outcome
  })
}
