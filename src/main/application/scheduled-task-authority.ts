import { canonicalJson } from '@shared/canonical-json'
import type {
  LocalSessionAuthorityLimits,
  LocalSessionProfileScope,
} from '@shared/types/local-session-profile'
import {
  type HeartbeatSettingsInput,
  isNewChatLaunchTarget,
  type ScheduledTaskPatch,
  type ScheduledTaskTarget,
} from '@shared/types/scheduled-task'
import * as Effect from 'effect/Effect'
import { isLocalUserCallerId } from '@shared/utils/local-user-caller'
import { listAppWideAgentDefinitions } from '../agents/agent-definition-catalog'
import {
  type ScheduledTaskRecord,
  ScheduledTaskRepository,
} from '../ports/scheduled-task-repository'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import {
  intersectReachableAuthorityLimits,
  localUserWithinLimits,
} from './local-session-authority-limits'
import { rejectedOutcome } from './scheduled-task-heartbeat-settings'
import { LOCAL_USER_TASK_OWNER, type ScheduledTaskPrincipal } from './scheduled-task-principal'
import { authorizeScheduledTaskTarget } from './scheduled-task-target-authorization'

/**
 * What the owner of a Heartbeat stopped at firing can do. A Heartbeat keeps its Session, so this
 * names what the app editor and `openwaggle schedules update` both let them change.
 */
export const HEARTBEAT_OWNER_REMEDY =
  'Its owner can change its prompt, stop condition or Wake check, then turn it on again, to run it with their own access.'

/**
 * What a caller refused when it creates or edits such a Heartbeat can do: an agent, or the local
 * user editing the target of a task a CLI client profile owns, whose edit keeps the limits.
 */
export const HEARTBEAT_AGENT_REMEDY =
  'Only its owner can set it up this way, with their own access.'

/**
 * Why a Heartbeat held to `limits` may not wake its Session, or null. Its Run starts as the
 * task's owner, and the agent working in that Run takes its reach and Authorization ceiling from
 * both the owner and its own Session. When those exceed the limits (every project for an agent
 * held to fewer, YOLO for an agent held to ask-for-approval), the Run would do more than the agent
 * that created the task could, so the Heartbeat is refused instead (ADR 0058 amendment).
 */
export function heartbeatBoundaryRefusal(input: {
  readonly ownerCallerId: string
  readonly limits: LocalSessionAuthorityLimits | null
  readonly sessionId: string
  /** What the caller who reads the refusal can do about it. */
  readonly remedy: string
}) {
  return Effect.gen(function* () {
    const { limits } = input
    if (!limits) return null
    const repository = yield* ScheduledTaskRepository
    const target = yield* repository.sessionAuthorityBoundary(input.sessionId)
    if (!target) return null
    const owner = yield* repository.callerAuthorityBoundary(input.ownerCallerId)
    if (limits.scope.all !== true && owner.reachesEveryProject && target.reachesEveryProject) {
      return `This Heartbeat runs within an agent's access, which does not reach every project, but its Session does. ${input.remedy}`
    }
    if (
      limits.authorizationCeiling === 'ask-for-approval' &&
      owner.authorizationCeiling === 'yolo' &&
      target.authorizationCeiling === 'yolo'
    ) {
      return `This Heartbeat runs within an agent's access, which has to ask for approval, but its Session can run in YOLO mode. ${input.remedy}`
    }
    return null
  })
}

/**
 * Why a changed Heartbeat may not run as it now would, or null: checked when the edit changes its
 * Session or the limits it runs within, whoever made the edit.
 */
export function changedHeartbeatBoundaryRefusal(
  current: Pick<ScheduledTaskRecord, 'target' | 'creatorCallerId' | 'authorityLimits'>,
  next: Pick<ScheduledTaskRecord, 'target' | 'creatorCallerId' | 'authorityLimits'>,
) {
  if (next.target.kind !== 'heartbeat') return Effect.succeed(null)
  const unchanged =
    canonicalJson(current.target) === canonicalJson(next.target) &&
    current.creatorCallerId === next.creatorCallerId &&
    canonicalJson(current.authorityLimits) === canonicalJson(next.authorityLimits)
  if (unchanged) return Effect.succeed(null)
  return heartbeatBoundaryRefusal({
    ownerCallerId: next.creatorCallerId,
    limits: next.authorityLimits,
    sessionId: next.target.sessionId,
    // The owner's own change of work lifts the limits, so only another caller's edit is refused.
    remedy: HEARTBEAT_AGENT_REMEDY,
  })
}

/** The refusal for a Launch schedule a catalog-wide agent aims at a project OpenWaggle does not know. */
/**
 * A Launch schedule with no project starts each Chat in a new, empty Chat folder, so only an
 * app-wide Agent definition can specialize it (ADR 0076). It is checked when the task is saved, as
 * a run would otherwise fail on it each time.
 */
function newChatAgentDefinitionRefusal(target: ScheduledTaskTarget) {
  if (!isNewChatLaunchTarget(target) || !target.agentDefinitionName) return Effect.succeed(null)
  const name = target.agentDefinitionName
  return Effect.tryPromise(() => listAppWideAgentDefinitions()).pipe(
    Effect.orElseSucceed(() => []),
    Effect.map((definitions) =>
      definitions.some((definition) => definition.name === name && !definition.loadError)
        ? null
        : `A new chat each run can use only an app-wide Agent definition, and ${JSON.stringify(
            name,
          )} is not one. Choose an app-wide Agent definition, leave it out, or launch in a project that has it.`,
    ),
  )
}

export const UNKNOWN_LAUNCH_PROJECT_MESSAGE =
  'An agent can only schedule launches in a project that already has a Session or Workspace in OpenWaggle.'

/**
 * Whether a Launch schedule an agent created must target a project OpenWaggle already knows: a
 * catalog-wide agent may name any path, so it is held to the project catalog, as the Hive tool
 * holds its own launches (ADR 0042). A narrower agent's scope already refuses other projects.
 */
export function launchNeedsKnownProject(
  creator: Pick<ScheduledTaskRecord['creator'], 'kind'>,
  scope: Pick<LocalSessionProfileScope, 'all'> | undefined,
) {
  return creator.kind === 'session-agent' && (scope === undefined || scope.all === true)
}

/**
 * What an agent may not schedule even where it could send the request by hand: a launch into a
 * project OpenWaggle does not know, or a Heartbeat whose Run would exceed the agent's authority.
 */
function agentTargetRefusal(principal: ScheduledTaskPrincipal, target: ScheduledTaskTarget) {
  return Effect.gen(function* () {
    const repository = yield* ScheduledTaskRepository
    if (target.kind === 'launch') {
      const scope = principal.caller.baseProfileScope ?? principal.caller.profileAuthority?.scope
      if (target.projectPath === null || !launchNeedsKnownProject(principal.creator, scope)) {
        return null
      }
      if (yield* repository.projectKnown(target.projectPath)) return null
      return { code: 'target_not_found', message: UNKNOWN_LAUNCH_PROJECT_MESSAGE } as const
    }
    const message = yield* heartbeatBoundaryRefusal({
      ownerCallerId: principal.creatorCallerId,
      limits: principal.authorityLimits,
      sessionId: target.sessionId,
      remedy: HEARTBEAT_AGENT_REMEDY,
    })
    return message ? ({ code: 'target_scope_denied', message } as const) : null
  })
}

type TaskWork = Pick<ScheduledTaskRecord, 'prompt' | 'target' | 'stopWhen' | 'wakeCheck'>

/** Whether `wakeCheck` sets a different command or failure policy than the task's own. */
function changesWakeCheck(
  current: TaskWork['wakeCheck'],
  wakeCheck: HeartbeatSettingsInput['wakeCheck'],
) {
  if (wakeCheck === undefined) return false
  if (wakeCheck === null || current === null) return wakeCheck !== current
  return (
    wakeCheck.command.trim() !== current.command ||
    (wakeCheck.onFailure ?? current.onFailure) !== current.onFailure
  )
}

/**
 * Whether a patch changes what the task runs. The app's editor sends the prompt, target and stop
 * condition with every save, so each field is compared with the stored value. The stop condition
 * and Wake check are normalised as `heartbeatFieldsFor` stores them. The prompt and target are
 * compared as given, which is how `mergedRecord` stores them, and the target in any key order.
 */
function changesWork(current: TaskWork, patch: ScheduledTaskPatch) {
  const stopWhen = patch.heartbeat?.stopWhen
  return (
    (patch.prompt !== undefined && patch.prompt !== current.prompt) ||
    (patch.target !== undefined && canonicalJson(patch.target) !== canonicalJson(current.target)) ||
    changesWakeCheck(current.wakeCheck, patch.heartbeat?.wakeCheck) ||
    // The Heartbeat Run's agent reads its stop condition and acts on it.
    (stopWhen !== undefined && (stopWhen?.trim() || null) !== current.stopWhen)
  )
}

/**
 * Who a task runs as once it is changed. Turning it on or off, or rescheduling it, changes
 * nothing. When a task's owner (the local user, or the CLI client profile whose task it is)
 * changes its prompt, target, stop condition or Wake check, it runs as them with their whole
 * authority from then on, though an agent created it with less. When a Session agent changes
 * them, the task keeps only what both it and the agent may do, so an agent cannot have a task
 * with more authority run what it wrote (ADR 0058 amendment).
 */
export function runsAsAfterUpdate(
  principal: ScheduledTaskPrincipal,
  current: Pick<
    ScheduledTaskRecord,
    | 'ownerKey'
    | 'creatorCallerId'
    | 'authorityLimits'
    | 'workByAgent'
    | 'prompt'
    | 'target'
    | 'stopWhen'
    | 'wakeCheck'
  >,
  patch: ScheduledTaskPatch,
) {
  return Effect.gen(function* () {
    const kept = {
      creatorCallerId: current.creatorCallerId,
      authorityLimits: current.authorityLimits,
      workByAgent: current.workByAgent,
    }
    if (!changesWork(current, patch)) return kept
    // Whoever changes its work now wrote what it runs.
    const workByAgent = !principal.localUser
    if (principal.localUser) {
      // A profile's task still runs as the profile, so it stays a profile's work.
      return current.ownerKey === LOCAL_USER_TASK_OWNER
        ? { creatorCallerId: principal.creatorCallerId, authorityLimits: null, workByAgent }
        : kept
    }
    if (!principal.authorityLimits) {
      // Only the owning profile itself: an unrestricted Session agent also has no limits, and its
      // edit must not lift the limits another agent's prompt runs within.
      return principal.creator.kind === 'profile' && principal.creatorCallerId === current.ownerKey
        ? { creatorCallerId: principal.creatorCallerId, authorityLimits: null, workByAgent }
        : { ...kept, workByAgent }
    }
    return {
      creatorCallerId: current.creatorCallerId,
      authorityLimits: yield* intersectReachableAuthorityLimits(
        current.authorityLimits,
        principal.authorityLimits,
      ),
      workByAgent,
    }
  })
}

/**
 * Who must be able to send the target's run request by hand. A Session agent never makes a Chat
 * itself, but a task it creates runs as the person it acts for, held to the agent's own limits,
 * and may start one for them: that caller is checked for a new chat each run (ADR 0076).
 */
function probeCaller(principal: ScheduledTaskPrincipal, target: ScheduledTaskTarget) {
  if (!isNewChatLaunchTarget(target) || principal.creator.kind !== 'session-agent') {
    return principal.caller
  }
  if (!isLocalUserCallerId(principal.creatorCallerId)) return principal.caller
  return localUserWithinLimits(
    {
      callerId: principal.creatorCallerId,
      ...(principal.workingDirectory ? { workingDirectory: principal.workingDirectory } : {}),
    },
    principal.authorityLimits,
  )
}

/** The target's project, after checking the caller could send its run request by hand. */
export function admitTarget(principal: ScheduledTaskPrincipal, target: ScheduledTaskTarget) {
  return Effect.gen(function* () {
    let projectPath: string | null = target.kind === 'launch' ? target.projectPath : null
    if (target.kind === 'heartbeat') {
      const targets = yield* SessionAuthorizationTargetRepository
      const resolved = yield* targets.resolve(target.sessionId).pipe(Effect.option)
      if (resolved._tag === 'None') {
        return rejectedOutcome('target_not_found', 'That Session was not found.')
      }
      // A Chat has no project (ADR 0076).
      projectPath = resolved.value.projectPath ?? null
    }
    const authorization = yield* authorizeScheduledTaskTarget(
      probeCaller(principal, target),
      target,
    )
    if (!authorization.authorized) {
      return rejectedOutcome(authorization.code, authorization.message)
    }
    const refusal = yield* agentTargetRefusal(principal, target)
    if (refusal) return rejectedOutcome(refusal.code, refusal.message)
    const definitionRefusal = yield* newChatAgentDefinitionRefusal(target)
    if (definitionRefusal) return rejectedOutcome('invalid_target', definitionRefusal)
    return { effect: 'admitted', projectPath } as const
  })
}
