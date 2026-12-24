/** Doubles for the Parallel Waggle operation service: a recording group service and settings. */
import {
  LineupId,
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type {
  Lineup,
  ParallelWaggleGroupSummary,
  ParallelWaggleOutcome,
} from '@shared/types/parallel-waggle'
import type { SessionCapability } from '@shared/types/session-capability'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import {
  type ParallelWaggleCommandCaller,
  ParallelWaggleService,
  type ParallelWaggleServiceShape,
} from '../../../ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from '../../../ports/parallel-waggle-settings-repository'
import { SessionAuthorizationTargetRepository } from '../../../ports/session-authorization-target-repository'
import { executeParallelWaggleOperation } from '../parallel-waggle-operations'

export const GROUP_ID = ParallelWaggleGroupId('group-1')
export const MODEL_A = SupportedModelId('anthropic/claude-sonnet-5-5')
export const MODEL_B = SupportedModelId('openai/gpt-5.4')

export function member(index: number, state: 'running' | 'done' | 'failed' = 'done') {
  return {
    id: ParallelWaggleMemberId(`member-${String(index)}`),
    groupId: GROUP_ID,
    sessionId: SessionId(`session-${String(index)}`),
    title: `Attempt ${String(index)}`,
    model: index % 2 === 0 ? MODEL_A : MODEL_B,
    thinkingLevel: 'medium',
    index,
    state,
    workspace: 'worktree',
    diff: { additions: 3, deletions: 1, files: 2 },
    startedAt: 1,
    durationMs: 10,
    costUsd: null,
    replyExcerpt: 'Done.',
    role: 'attempt',
  } as const
}

export function summary(states: readonly ('running' | 'done' | 'failed')[] = ['done', 'done']) {
  return {
    id: GROUP_ID,
    title: 'Fix the bug',
    promptExcerpt: 'Fix the bug',
    promptText: 'Fix the bug in the login form',
    projectPath: '/projects/app',
    baseRef: 'main',
    baseCommit: 'b'.repeat(40),
    workspace: 'separate-worktrees',
    autoFuse: false,
    fusionModel: null,
    fusionThinkingLevel: 'medium',
    status: 'running',
    createdAt: 1,
    updatedAt: 2,
    members: states.map((state, index) => member(index, state)),
  } as const satisfies ParallelWaggleGroupSummary
}

export function lineup(name: string, id: string, models = [MODEL_A, MODEL_B]) {
  return {
    id: LineupId(id),
    name,
    models: models.map((model) => ({ model, thinkingLevel: 'medium', attempts: 1 })),
    createdAt: 1,
    updatedAt: 1,
  } as const satisfies Lineup
}

export class Calls {
  created: unknown[] = []
  asked: unknown[] = []
  fused: unknown[] = []
  kept: unknown[] = []
  archived: unknown[] = []
  renamed: unknown[] = []
  retried: unknown[] = []
  /** What each group command that starts or messages Sessions was told of its caller. */
  commandCallers: { operation: string; caller: ParallelWaggleCommandCaller | undefined }[] = []
  /** The groups `inspectGroup` answers in turn; the last repeats. */
  inspections: { group: ParallelWaggleGroupSummary; settled: boolean }[] = []
  inspected = 0
  lineups: readonly Lineup[] = []
  defaultLineup: Lineup | null = null
  fusionModel: SupportedModelId | null = null
  /** The groups earlier commands made, by the idempotency key `groupForKey` finds them under. */
  groupsByKey = new Map<string, ParallelWaggleGroupSummary>()
  /** The Sessions the authorization repository knows, with the project each belongs to. */
  sessions = new Map<string, string | undefined>()
}

function applied(group: ParallelWaggleGroupSummary | null, created: readonly number[] = []) {
  return {
    status: 'applied',
    group,
    createdMemberIds: created.map((index) => ParallelWaggleMemberId(`member-${String(index)}`)),
  } as const satisfies ParallelWaggleOutcome
}

export function operationLayers(calls: Calls) {
  const service: ParallelWaggleServiceShape = {
    listGroups: () => Effect.succeed([summary()]),
    listHeldSessions: () => Effect.succeed([]),
    getGroup: (groupId) => Effect.succeed(groupId === GROUP_ID ? summary() : null),
    groupForKey: (key) => Effect.sync(() => calls.groupsByKey.get(key) ?? null),
    inspectGroup: () =>
      Effect.sync(() => {
        const next = calls.inspections[Math.min(calls.inspected, calls.inspections.length - 1)]
        calls.inspected += 1
        return next ?? null
      }),
    readReplies: (group) =>
      Effect.succeed(
        group.members.map((entry) => ({
          sessionId: entry.sessionId,
          reply: `Reply of ${entry.sessionId}`,
          truncated: false,
        })),
      ),
    askOtherModels: (command, caller) =>
      Effect.sync(() => {
        calls.asked.push(command)
        calls.commandCallers.push({ operation: 'ask', caller })
        return applied(summary(), [1])
      }),
    createGroup: (command, caller) =>
      Effect.sync(() => {
        calls.created.push(command)
        calls.commandCallers.push({ operation: 'create', caller })
        return applied(summary(), [0, 1])
      }),
    addAttempt: () => Effect.succeed(applied(summary())),
    startFusion: (command, caller) =>
      Effect.sync(() => {
        calls.fused.push(command)
        calls.commandCallers.push({ operation: 'fuse', caller })
        return applied(summary(), [2])
      }),
    keep: (command) =>
      Effect.sync(() => {
        calls.kept.push(command)
        return {
          status: 'applied',
          keptSessionId: SessionId('session-0'),
          worktrees: { removed: 1, kept: 0, keptReasons: [] },
        } as const
      }),
    archiveGroup: (command) =>
      Effect.sync(() => {
        calls.archived.push(command)
        return applied(null)
      }),
    detachMember: () => Effect.succeed(applied(summary())),
    retryAttempt: (command, caller) =>
      Effect.sync(() => {
        calls.retried.push(command)
        calls.commandCallers.push({ operation: 'retry', caller })
        return applied(summary())
      }),
    renameGroup: (command) =>
      Effect.sync(() => {
        calls.renamed.push(command)
        return applied(summary())
      }),
  }
  return Layer.mergeAll(
    Layer.succeed(ParallelWaggleService, ParallelWaggleService.of(service)),
    Layer.succeed(
      ParallelWaggleSettingsRepository,
      ParallelWaggleSettingsRepository.of({
        listLineups: () => Effect.succeed(calls.lineups),
        saveLineup: () => Effect.die(new Error('unused')),
        deleteLineup: () => Effect.void,
        getDefaults: () =>
          Effect.succeed({
            workspace: 'separate-worktrees',
            autoFuse: false,
            fusionModel: calls.fusionModel,
            fusionThinkingLevel: 'medium',
          }),
        setDefaults: (defaults) => Effect.succeed(defaults),
        getDefaultLineup: () => Effect.succeed(calls.defaultLineup),
        getDefaultLineups: () =>
          Effect.succeed({ effective: calls.defaultLineup, ownId: null, projectId: null }),
        setDefaultLineup: () => Effect.void,
      }),
    ),
    Layer.succeed(
      SessionAuthorizationTargetRepository,
      SessionAuthorizationTargetRepository.of({
        runInputWidensReach: () => Effect.succeed(false),
        resolve: (sessionId) =>
          Effect.sync(() => {
            const projectPath = calls.sessions.get(sessionId)
            return {
              sessionId,
              ...(projectPath === undefined ? {} : { projectPath }),
              hiveRootSessionId: sessionId,
              authorizationCeiling: 'yolo' as const,
            }
          }),
        resolveDelegation: () => Effect.die(new Error('unused')),
        listLiveDerivedAuthorities: () => Effect.succeed([]),
      }),
    ),
  )
}

export const PERSON: LocalSessionCallerIdentity = { callerId: 'gui:local-user' }

export function profileCaller(
  capabilities: readonly SessionCapability[],
  projectPaths: readonly string[] = ['/projects/app'],
  authorizationCeiling: 'yolo' | 'ask-for-approval' = 'yolo',
) {
  return {
    callerId: 'profile:ci',
    profileAuthority: {
      profileId: 'ci',
      profileName: 'ci',
      capabilities,
      scope: { projectPaths: [...projectPaths] },
      authorizationCeiling,
    },
  } as const satisfies LocalSessionCallerIdentity
}

export function runOperation(
  calls: Calls,
  command: ParallelWaggleOperationCommand,
  caller: LocalSessionCallerIdentity = PERSON,
  signal?: AbortSignal,
) {
  return Effect.runPromise(
    executeParallelWaggleOperation(
      { caller, request: { contractVersion: 1, requestId: 'request-1', command } },
      signal,
    ).pipe(Effect.provide(operationLayers(calls))),
  )
}
