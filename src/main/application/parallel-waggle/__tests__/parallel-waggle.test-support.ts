/**
 * Test doubles for the Parallel Waggle group service: a real SQLite group repository on a migrated
 * database, and in-memory Sessions, Git and model policy that record what the service asked.
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ParallelWaggleMemberId, SessionId, SupportedModelId } from '@shared/types/brand'
import type {
  CreateParallelWaggleGroupCommand,
  ParallelWaggleDefaults,
  ParallelWaggleGroupEvent,
} from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach } from 'vitest'
import { makeSqliteParallelWaggleGroupRepository } from '../../../adapters/sqlite-parallel-waggle-group-repository'
import type { ParallelWaggleSessionFacts } from '../../../domain/parallel-waggle/parallel-waggle-session-facts'
import type {
  ParallelWaggleLaunchInput,
  ParallelWaggleSessionsShape,
} from '../../../ports/parallel-waggle-sessions'
import type { ParallelWaggleWorkspacesShape } from '../../../ports/parallel-waggle-workspaces'
import { runMigrations } from '../../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../../services/database-migrations'
import {
  insertSession,
  withMigrationDatabase,
} from '../../../services/__tests__/database-migrations.test-harness'
import { makeParallelWaggleCaches, type ParallelWaggleContext } from '../parallel-waggle-context'
import { makeParallelWaggleGroupService } from '../parallel-waggle-group-service'
import { makeAdmission } from './parallel-waggle-admission.test-support'
import { AskState, makeAskDoubles } from './parallel-waggle-ask.test-support'

export const MODEL_A = 'anthropic/claude-sonnet-5-5'
export const MODEL_B = 'openai/gpt-5.4'
export const FUSION_MODEL = 'anthropic/claude-opus-5'
export const PROJECT = '/projects/app'
export const BASE_COMMIT = 'b'.repeat(40)

export function temporaryRoot() {
  const root = { path: '' }
  beforeEach(async () => {
    root.path = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-parallel-waggle-'))
  })
  afterEach(async () => {
    await fs.rm(root.path, { recursive: true, force: true })
  })
  return root
}

/** The database folder the latest `withGroupService` call used. */
export const lastFolder = { path: '' }

export const DEFAULTS: ParallelWaggleDefaults = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
}

export class World {
  launches: ParallelWaggleLaunchInput[] = []
  restarts: { sessionId: string; prompt: string; attachmentIds: readonly string[] }[] = []
  /** What Ask other models reads, and the forks it makes. */
  ask = new AskState()
  setupHeld = new Set<string>()
  setupReleased = new Set<string>()
  refuseRestarts = false
  archived: string[] = []
  interrupted: string[] = []
  discarded: string[] = []
  copyCalls = 0
  factsReads = 0
  removed: { worktreePath: string; force: boolean }[] = []
  snapshots: { workingPath: string; sessionId: string }[] = []
  events: ParallelWaggleGroupEvent[] = []
  facts = new Map<string, Partial<ParallelWaggleSessionFacts>>()
  /** Facts reads that follow an interrupt before the Session's Run clears, for a slow teardown. */
  runClearsAfterReads = new Map<string, number>()
  /** Sessions whose Run an interrupt does not clear: a teardown that hangs. */
  stuckRuns = new Set<string>()
  replies = new Map<string, string>()
  diffs = new Map<string, { additions: number; deletions: number; files: number } | null>()
  diffText = 'diff --git a/x b/x\n+changed\n'
  contextWindow = 200_000
  defaults: ParallelWaggleDefaults = DEFAULTS
  base: { ref: string | null; commit: string } | null = { ref: 'main', commit: BASE_COMMIT }
  restrictedProviders = new Set<string>(['bedrock'])
  failLaunches = 0
  refuseLaunches = false
  refuseLaunchAt: number | null = null
  launchAttempts = 0
  removalRefusal: string | null = null
  clock = 1_000
  private counter = 0
  sessionCounter = 0
  nextId() {
    this.counter += 1
    return `id-${String(this.counter)}`
  }
}

function factsFor(world: World, sessionId: string) {
  const facts: ParallelWaggleSessionFacts = {
    sessionId: SessionId(sessionId),
    archived: false,
    title: `Title of ${sessionId}`,
    worktreePath: `/worktrees/${sessionId}`,
    worktreeReady: true,
    run: 'completed',
    activeRunId: null,
    hasMessages: true,
    pendingInteraction: false,
    descendantRunActive: false,
    startedAt: 100,
    durationMs: 5000,
    piSessionId: `pi-${sessionId}`,
    updatedAt: 200,
    ...world.facts.get(sessionId),
  }
  return facts
}

function clearRun(world: World, sessionId: string) {
  world.facts.set(sessionId, { ...world.facts.get(sessionId), run: 'completed', activeRunId: null })
}

export function makeSessions(world: World, sql: SqlClient.SqlClient) {
  const shape: ParallelWaggleSessionsShape = {
    launch: (input) =>
      Effect.gen(function* () {
        if (world.failLaunches > 0) {
          world.failLaunches -= 1
          return yield* Effect.fail(new Error('The Host is busy.'))
        }
        world.launchAttempts += 1
        if (world.refuseLaunches || world.refuseLaunchAt === world.launchAttempts) {
          return { status: 'refused', message: 'No.' } as const
        }
        world.launches.push(input)
        world.sessionCounter += 1
        const sessionId = `session-${String(world.sessionCounter)}`
        yield* insertSession(sql, sessionId).pipe(Effect.orDie)
        return {
          status: 'launched',
          sessionId: SessionId(sessionId),
          runId: `run-${sessionId}`,
        } as const
      }),
    ...makeAskDoubles(world, sql),
    facts: (sessionId) =>
      Effect.sync(() => {
        world.factsReads += 1
        const left = world.runClearsAfterReads.get(sessionId)
        if (left !== undefined && world.interrupted.includes(sessionId)) {
          world.runClearsAfterReads.set(sessionId, left - 1)
          if (left <= 0) clearRun(world, sessionId)
        }
        return factsFor(world, sessionId)
      }),
    setupState: (sessionId) =>
      Effect.sync(() => {
        if (world.setupHeld.has(sessionId)) return 'held' as const
        if (!world.setupReleased.delete(sessionId)) return 'clear' as const
        return 'released' as const
      }),
    restart: ({ sessionId, prompt, attachmentIds }) =>
      Effect.sync(() => {
        if (world.refuseRestarts) return { status: 'refused', message: 'No.' } as const
        world.restarts.push({ sessionId, prompt, attachmentIds })
        // The Run starts: it is active until the test says it ended.
        world.facts.set(sessionId, {
          ...world.facts.get(sessionId),
          run: 'active',
          activeRunId: `rerun-${sessionId}`,
          hasMessages: true,
        })
        return { status: 'started' } as const
      }),
    lastReply: ({ sessionId }) => Effect.succeed(world.replies.get(sessionId) ?? null),
    costUsd: () => Effect.succeed(0.25),
    interrupt: ({ sessionId }) =>
      Effect.sync(() => {
        world.interrupted.push(sessionId)
        if (!world.stuckRuns.has(sessionId) && !world.runClearsAfterReads.has(sessionId)) {
          clearRun(world, sessionId)
        }
      }),
    archive: (sessionId) =>
      Effect.sync(() => {
        world.archived.push(sessionId)
        world.facts.set(sessionId, { ...world.facts.get(sessionId), archived: true })
      }),
    copyAttachments: ({ attachmentIds, copies, to }) =>
      Effect.sync(() => {
        world.copyCalls += 1
        return Array.from({ length: copies }, (_, copy) =>
          attachmentIds.map((id) => `${id}-${to}-${String(copy)}`),
        )
      }),
    discardAttachments: ({ attachmentIds }) =>
      Effect.sync(() => void world.discarded.push(...attachmentIds)),
  }
  return shape
}

const NONE = { additions: 0, deletions: 0, files: 0 }

export function makeWorkspaces(world: World) {
  const shape: ParallelWaggleWorkspacesShape = {
    resolveBase: () => Effect.succeed(world.base),
    diffStats: ({ workingPath }) =>
      Effect.succeed(world.diffs.get(workingPath) ?? (world.diffs.has(workingPath) ? null : NONE)),
    snapshot: ({ workingPath, sessionId }) =>
      Effect.sync(() => {
        world.snapshots.push({ workingPath, sessionId })
        const changed = (world.diffs.get(workingPath)?.files ?? 0) > 0
        return {
          ref: `refs/openwaggle/turn-checkpoints/${sessionId}/parallel-waggle-snapshot`,
          commit: `snap-${sessionId}`,
          hasChanges: changed,
        }
      }),
    readDiff: ({ maxChars }) =>
      Effect.succeed(
        world.diffText.length > maxChars
          ? { status: 'too-large' as const }
          : { status: 'read' as const, text: world.diffText },
      ),
    removeWorktree: ({ worktreePath, force }) =>
      Effect.sync(() => {
        if (world.removalRefusal !== null) {
          return { removed: false, reason: world.removalRefusal } as const
        }
        world.removed.push({ worktreePath, force })
        return { removed: true } as const
      }),
  }
  return shape
}

export function makeContext(world: World, sql: SqlClient.SqlClient) {
  const context: ParallelWaggleContext = {
    repository: makeSqliteParallelWaggleGroupRepository(sql),
    sessions: makeSessions(world, sql),
    workspaces: makeWorkspaces(world),
    admission: makeAdmission(world),
    events: { publish: (event) => Effect.sync(() => void world.events.push(event)) },
    settings: {
      listLineups: () => Effect.succeed([]),
      saveLineup: () => Effect.die(new Error('unused')),
      deleteLineup: () => Effect.void,
      getDefaults: () => Effect.succeed(world.defaults),
      setDefaults: (defaults) => Effect.succeed(defaults),
      getDefaultLineup: () => Effect.succeed(null),
      setDefaultLineup: () => Effect.void,
    },
    now: () => world.clock,
    newId: () => world.nextId(),
    caches: makeParallelWaggleCaches(),
  }
  return context
}

/**
 * Runs `body` on a migrated database with a service built over the doubles. A call gets a database
 * of its own; `reopen` names a folder an earlier call used, as a Host restart does.
 */
export async function withGroupService<A>(
  root: { path: string },
  world: World,
  body: (input: {
    readonly sql: SqlClient.SqlClient
    readonly ctx: ParallelWaggleContext
    readonly parts: ReturnType<typeof makeParallelWaggleGroupService>
    readonly rebuild: () => ReturnType<typeof makeParallelWaggleGroupService>
  }) => Effect.Effect<A, unknown, SqlClient.SqlClient>,
  reopen?: string,
) {
  const folder = reopen ?? (await fs.mkdtemp(path.join(root.path, 'db-')))
  lastFolder.path = folder
  return withMigrationDatabase(folder, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations(APP_MIGRATIONS)
      const ctx = makeContext(world, sql)
      const parts = makeParallelWaggleGroupService(ctx)
      // A Host restart: new in-memory state over the same database.
      const rebuild = () => makeParallelWaggleGroupService(makeContext(world, sql))
      return yield* body({ sql, ctx, parts, rebuild })
    }),
  )
}

const DEFAULT_MODELS = [
  { model: SupportedModelId(MODEL_A), thinkingLevel: 'high', attempts: 2 },
  { model: SupportedModelId(MODEL_B), thinkingLevel: 'medium', attempts: 1 },
] as const satisfies CreateParallelWaggleGroupCommand['models']

export function createCommand(overrides: Partial<CreateParallelWaggleGroupCommand> = {}) {
  return {
    idempotencyKey: 'create-1',
    projectPath: PROJECT,
    prompt: { text: 'Add the thing\nwith care', attachments: [] },
    models: DEFAULT_MODELS,
    ...overrides,
  } satisfies CreateParallelWaggleGroupCommand
}

export function memberIdAt(ids: readonly ParallelWaggleMemberId[], index: number) {
  const id = ids[index]
  if (id === undefined) throw new Error(`The group has no member ${String(index)}.`)
  return id
}

export const unknownMemberId = ParallelWaggleMemberId('nobody')
