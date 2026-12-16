import { matchBy } from '@diegogbrisa/ts-match'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import {
  requiredSessionControlCapabilities,
  requiredSessionLifecycleCapabilities,
  requiredSessionQueryCapabilities,
} from '../domain/session-control/session-capability-authorization'
import { makesChatForThePerson } from '../domain/session-control/chat-creation'
import { LocalSessionCommandAuthorizationError } from '../errors'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import { SettingsService } from '../services/settings-service'
import { authorizeLocalSessionCommandCapabilities } from './local-session-capability-authorization'
import { authorizeDelegationFilterTargets } from './local-session-delegation-filter-authorization'
import {
  authorizeTargetForCaller,
  derivedAuthorityForTarget,
  type LocalSessionAuthorizationTarget,
  projectAuthorizationTarget,
} from './local-session-derived-authority'
import { authorizeInterruptDescendantTargets } from './local-session-descendant-authorization'
import { authorizeRunInputReach } from './local-session-run-input-reach'
import { resolveQueryAuthorizationTarget } from './local-session-query-authorization-target'
import { isUnscopedSessionDiscovery } from './local-session-unscoped-discovery'

export {
  profileAuthorityForCapabilities,
  refreshNamedProfileCaller,
} from './local-session-derived-authority'

type AuthorizedLocalSessionCommandPayload = Exclude<
  LocalSessionCommandPayload,
  {
    contract:
      | 'local-ui-v1'
      | 'local-attachments-v1'
      | 'local-compaction-v1'
      | 'local-compaction-cancel-v1'
      | 'session-waggle-v1'
      | 'session-waggle-cancel-v1'
      | 'scheduled-tasks-v1'
      | 'host-ui-v1'
      | 'desktop-service-v1'
      | 'local-update-v1'
      | 'local-host-v1'
  }
>

function requestedRunAuthorizationOverride(payload: AuthorizedLocalSessionCommandPayload) {
  if (payload.contract === 'session-query-v2' || payload.contract === 'local-access-v1') return
  if (payload.contract === 'session-lifecycle-v2') {
    return matchBy(payload.request.command, 'operation')
      .with('create', 'fork', () => undefined)
      .with('launch', 'spawn', (command) => command.runAuthorizationOverride)
      .exhaustive()
  }
  return matchBy(payload.request.command, 'operation')
    .with('start', 'message', (command) => command.runAuthorizationOverride)
    .with(
      'follow-up',
      'replace',
      'steer',
      'interrupt',
      'interrupt-descendants',
      'request-respond',
      'approval-respond',
      'authorization-set',
      'promote',
      'queue-withdraw',
      'queue-reorder',
      'queue-pause',
      'queue-resume',
      'queue-adopt',
      'queue-edit-begin',
      'queue-edit-save',
      'queue-edit-cancel',
      'report',
      'delegation-submit',
      'delegation-claim',
      'delegation-conflict-acknowledge',
      'delegation-dependency',
      'delegation-propose-amendment',
      'delegation-amend',
      'delegation-state',
      'delegation-request-revision',
      'delegation-accept',
      'delegation-reopen',
      'delegation-cancel',
      'delegation-verify',
      'export-cancel',
      'export-create',
      'rename',
      'archive',
      'unarchive',
      'handoff',
      () => undefined,
    )
    .exhaustive()
}

function requiredCapabilities(payload: AuthorizedLocalSessionCommandPayload) {
  if (payload.contract === 'local-access-v1') return []
  return payload.contract === 'session-control-v2'
    ? requiredSessionControlCapabilities(payload.request.command)
    : payload.contract === 'session-lifecycle-v2'
      ? requiredSessionLifecycleCapabilities(payload.request.command)
      : requiredSessionQueryCapabilities(payload.request.query)
}

function targetAuthorizationCeiling(target: unknown) {
  if (typeof target !== 'object' || target === null || !('authorizationCeiling' in target)) return
  const ceiling = target.authorizationCeiling
  return ceiling === 'yolo' || ceiling === 'ask-for-approval' ? ceiling : undefined
}

function isAuthorizationTarget(target: unknown): target is LocalSessionAuthorizationTarget {
  return typeof target === 'object' && target !== null
}

function authorizationCeilingExceeded() {
  return Effect.fail(
    new LocalSessionCommandAuthorizationError({ code: 'authorization_ceiling_exceeded' }),
  )
}

function requestsForbiddenCeilingMutation(
  caller: LocalSessionCallerIdentity,
  payload: AuthorizedLocalSessionCommandPayload,
) {
  if (caller.profileAuthority?.authorizationCeiling !== 'ask-for-approval') return false
  if (payload.contract !== 'session-control-v2') return false
  const command = payload.request.command
  if (command.operation === 'authorization-set') {
    return command.authorizationMode !== 'ask-for-approval'
  }
  return command.operation === 'steer' || command.operation === 'promote'
}

function requestedCeilings(caller: LocalSessionCallerIdentity, target: unknown) {
  const targetCeiling = targetAuthorizationCeiling(target)
  const derivedCeiling = isAuthorizationTarget(target)
    ? derivedAuthorityForTarget(caller, target)?.authorizationCeiling
    : undefined
  return [
    caller.profileAuthority?.authorizationCeiling,
    targetCeiling,
    derivedCeiling,
  ] satisfies readonly (string | undefined)[]
}

/** Names the remedy for the YOLO refusal every new install meets on its first `run --yolo`. */
const GLOBAL_DEFAULT_LIMITS_YOLO_DETAIL =
  'YOLO needs Default access mode set to YOLO (Full Access) in Settings > Permissions.'

function authorizeCeiling(
  caller: LocalSessionCallerIdentity,
  payload: AuthorizedLocalSessionCommandPayload,
  target: unknown,
) {
  if (requestsForbiddenCeilingMutation(caller, payload)) return authorizationCeilingExceeded()
  const requested = requestedRunAuthorizationOverride(payload)
  if (requested !== 'yolo') return Effect.void
  const targetCeiling = targetAuthorizationCeiling(target)
  const exceedsCeiling = requestedCeilings(caller, target).includes('ask-for-approval')
  if (exceedsCeiling) return authorizationCeilingExceeded()
  if (caller.profileAuthority || targetCeiling === 'yolo') return Effect.void
  return Effect.gen(function* () {
    const settings = yield* SettingsService
    const snapshot = yield* settings.get()
    if (snapshot.defaultAuthorizationMode !== 'yolo') {
      return yield* Effect.fail(
        new LocalSessionCommandAuthorizationError({
          code: 'authorization_ceiling_exceeded',
          detail: GLOBAL_DEFAULT_LIMITS_YOLO_DETAIL,
        }),
      )
    }
  })
}

/** Only the person, or a Scheduled task acting for them, makes a Chat (ADR 0076). */
function authorizeChatCreation(
  caller: LocalSessionCallerIdentity,
  payload: AuthorizedLocalSessionCommandPayload,
) {
  return payload.contract === 'session-lifecycle-v2' &&
    isChatLifecycleCommand(payload.request.command) &&
    !makesChatForThePerson(caller)
    ? Effect.fail(new LocalSessionCommandAuthorizationError({ code: 'target_scope_denied' }))
    : Effect.void
}

function resolveAuthorizationTarget(payload: AuthorizedLocalSessionCommandPayload) {
  if (payload.contract === 'local-access-v1') return Effect.succeed({})
  if (payload.contract === 'session-query-v2') return resolveQueryAuthorizationTarget(payload)
  return Effect.gen(function* () {
    const repository = yield* SessionAuthorizationTargetRepository
    if (payload.contract === 'session-control-v2') {
      return yield* repository.resolve(payload.request.command.sessionId)
    }
    if (payload.request.command.operation === 'fork') {
      return yield* repository.resolve(payload.request.command.sourceSessionId)
    }
    if (payload.request.command.operation === 'spawn') {
      return yield* repository.resolve(payload.request.command.parentSessionId)
    }
    const command = payload.request.command
    return projectAuthorizationTarget(
      isChatLifecycleCommand(command) ? undefined : command.projectPath,
    )
  })
}

function authorizeWaitTargets(
  caller: LocalSessionCallerIdentity,
  payload: Extract<LocalSessionCommandPayload, { contract: 'session-query-v2' }>,
) {
  if (payload.request.query.operation !== 'wait') return Effect.succeed(false)
  const query = payload.request.query
  return Effect.gen(function* () {
    const repository = yield* SessionAuthorizationTargetRepository
    for (const waitTarget of query.targets) {
      const target = yield* repository.resolve(waitTarget.sessionId)
      const authorization = authorizeTargetForCaller(
        caller,
        target,
        requiredSessionQueryCapabilities(query),
      )
      if (!authorization.authorized) {
        return yield* Effect.fail(
          new LocalSessionCommandAuthorizationError({ code: authorization.code }),
        )
      }
    }
    return true
  })
}

function classifyLocalSessionPayload(payload: LocalSessionCommandPayload) {
  return matchBy(payload, 'contract')
    .with(
      'local-ui-v1',
      'host-ui-v1',
      'desktop-service-v1',
      'local-update-v1',
      'local-host-v1',
      'local-attachments-v1',
      'local-compaction-v1',
      'local-compaction-cancel-v1',
      'session-waggle-v1',
      'session-waggle-cancel-v1',
      // Scheduled tasks authorize themselves (`scheduled-task-commands.ts`); never as a probe.
      'scheduled-tasks-v1',
      () => ({ kind: 'gui-only' as const }),
    )
    .otherwise((payload) => ({ kind: 'external' as const, payload }))
}

export function authorizeLocalSessionCommand(input: {
  readonly caller: LocalSessionCallerIdentity
  readonly payload: LocalSessionCommandPayload
}) {
  return Effect.gen(function* () {
    const classified = classifyLocalSessionPayload(input.payload)
    if (classified.kind === 'gui-only') {
      return yield* Effect.fail(
        new LocalSessionCommandAuthorizationError({ code: 'capability_denied' }),
      )
    }
    const payload = classified.payload
    yield* authorizeLocalSessionCommandCapabilities(input.caller, payload)
    if (payload.contract === 'local-access-v1') return
    if (
      payload.contract === 'session-query-v2' &&
      (yield* authorizeWaitTargets(input.caller, payload))
    ) {
      return
    }
    yield* authorizeDelegationFilterTargets(input.caller, payload)
    if (isUnscopedSessionDiscovery(payload)) return
    if (
      payload.contract === 'session-control-v2' &&
      payload.request.command.operation === 'interrupt-descendants'
    ) {
      const repository = yield* SessionAuthorizationTargetRepository
      const ancestor = yield* repository.resolve(payload.request.command.sessionId)
      yield* authorizeCeiling(input.caller, payload, ancestor)
      yield* authorizeInterruptDescendantTargets({
        caller: input.caller,
        ancestor,
        required: requiredSessionControlCapabilities(payload.request.command),
      })
      return
    }
    yield* authorizeChatCreation(input.caller, payload)
    const target = yield* resolveAuthorizationTarget(payload)
    yield* authorizeCeiling(input.caller, payload, target)
    const authorization = authorizeTargetForCaller(
      input.caller,
      target,
      requiredCapabilities(payload),
    )
    if (!authorization.authorized) {
      return yield* Effect.fail(
        new LocalSessionCommandAuthorizationError({ code: authorization.code }),
      )
    }
    yield* authorizeRunInputReach(input.caller, payload)
  })
}

export {
  authorizeLocalSessionActiveRun,
  authorizeLocalSessionEvent,
} from './local-session-event-authorization'
