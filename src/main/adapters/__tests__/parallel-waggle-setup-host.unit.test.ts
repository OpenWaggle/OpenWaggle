/**
 * Workspace setup adoption and state checks for Parallel Waggle Attempts (ADR 0100). Each Attempt
 * has its own worktree and preparation snapshot; answering the project's shared setup on one
 * Attempt adopts that answer onto its siblings so one answer unblocks the whole group.
 */
import { SessionId } from '@shared/types/brand'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { ActionCatalogService } from '../../ports/action-catalog-service'
import type { ActionRunWorkspace } from '../../ports/action-run-service'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { sessionSetupState, settleSessionSetup } from '../parallel-waggle-setup-host'
import { fixture } from '../project-actions/__tests__/workspace-preparation.test-fixture'

const SESSION_A = SessionId('attempt-a')
const SESSION_B = SessionId('attempt-b')
const SESSION_LOCAL = SessionId('attempt-local')

const WORKSPACE_A: ActionRunWorkspace = {
  workspaceId: 'ws-a',
  projectPath: '/repo',
  workspacePath: '/repo/wt-a',
  sessionId: String(SESSION_A),
}

const WORKSPACE_B: ActionRunWorkspace = {
  workspaceId: 'ws-b',
  projectPath: '/repo',
  workspacePath: '/repo/wt-b',
  sessionId: String(SESSION_B),
}

function makeReviewRequiredWorld() {
  const test = fixture()
  test.change({
    ...test.catalog(),
    preparation: test.catalog().preparation.map((entry) => ({
      ...entry,
      source: 'project' as const,
      review: 'required' as const,
    })),
  })
  const bound = new Map<
    string,
    {
      readonly id: string
      readonly kind: 'managed-worktree' | 'local'
      readonly projectPath: string
      readonly workingPath: string
      readonly pending: boolean
    }
  >([
    [
      String(SESSION_A),
      {
        id: WORKSPACE_A.workspaceId,
        kind: 'managed-worktree',
        projectPath: '/repo',
        workingPath: '/repo/wt-a',
        pending: false,
      },
    ],
    [
      String(SESSION_B),
      {
        id: WORKSPACE_B.workspaceId,
        kind: 'managed-worktree',
        projectPath: '/repo',
        workingPath: '/repo/wt-b',
        pending: false,
      },
    ],
    [
      String(SESSION_LOCAL),
      {
        id: 'ws-local',
        kind: 'local',
        projectPath: '/repo',
        workingPath: '/repo',
        pending: false,
      },
    ],
  ])

  const layer = Layer.mergeAll(
    Layer.succeed(
      SessionWorkspaceResourceRepository,
      fromPartial({
        getBound: (sessionId: SessionId) => Effect.succeed(bound.get(String(sessionId)) ?? null),
      }),
    ),
    Layer.succeed(
      ActionCatalogService,
      fromPartial({
        read: () => Effect.sync(() => test.catalog()),
      }),
    ),
    Layer.succeed(
      WorkspacePreparationService,
      fromPartial({
        read: (workspace: ActionRunWorkspace) => Effect.promise(() => test.engine.read(workspace)),
        adopt: (workspace: ActionRunWorkspace, revision: number) =>
          Effect.promise(() => test.engine.adopt(workspace, revision)),
      }),
    ),
  )

  return { test, layer }
}

/** Captures both Attempts' snapshots and stops both at setup review, as their first Runs do. */
async function stopBothForReview(test: ReturnType<typeof makeReviewRequiredWorld>['test']) {
  await test.engine.capture(WORKSPACE_A)
  await test.engine.capture(WORKSPACE_B)
  await expect(test.engine.requireSetup(WORKSPACE_A)).rejects.toThrow()
  await expect(test.engine.requireSetup(WORKSPACE_B)).rejects.toThrow()
}

/** Records the person's review on Attempt A and updates the shared project catalog as the app does. */
async function answerOnAttemptA(
  test: ReturnType<typeof makeReviewRequiredWorld>['test'],
  enabled: boolean,
) {
  const stateA = await test.engine.read(WORKSPACE_A)
  if (stateA === null) throw new Error('missing state A')
  await test.engine.review(WORKSPACE_A, 'setup', enabled, stateA.revision)
  test.change({
    ...test.catalog(),
    preparation: test.catalog().preparation.map((entry) => ({
      ...entry,
      review: enabled ? ('enabled' as const) : ('disabled' as const),
    })),
  })
}

describe('Parallel Waggle Workspace setup adoption (ADR 0100)', () => {
  it('reports held while setup awaits review, and clear for a shared-folder Session', async () => {
    const { test, layer } = makeReviewRequiredWorld()
    await stopBothForReview(test)

    const states = await Effect.runPromise(
      Effect.all([
        sessionSetupState(SESSION_A),
        sessionSetupState(SESSION_B),
        sessionSetupState(SESSION_LOCAL),
      ]).pipe(Effect.provide(layer)),
    )
    expect(states).toEqual(['held', 'held', 'clear'])
  })

  it.each([
    ['Keep it off', false, 'skipped', 0],
    ['Turn on this version', true, 'succeeded', 1],
  ] as const)(
    'releases both Attempts after "%s" on Attempt A and lets Attempt B run',
    async (_label, enabled, expectedStatus, expectedExecutions) => {
      const { test, layer } = makeReviewRequiredWorld()
      await stopBothForReview(test)
      await answerOnAttemptA(test, enabled)

      const [stateA, stateB] = await Effect.runPromise(
        Effect.all([sessionSetupState(SESSION_A), sessionSetupState(SESSION_B)]).pipe(
          Effect.provide(layer),
        ),
      )
      expect(stateA).toBe('released')
      expect(stateB).toBe('released')

      // Attempt B's snapshot now carries the adopted answer, so its next Run passes requireSetup.
      await test.engine.requireSetup(WORKSPACE_B)
      expect((await test.engine.read(WORKSPACE_B))?.setup.status).toBe(expectedStatus)
      expect(test.execute).toHaveBeenCalledTimes(expectedExecutions)
    },
  )

  it('reports clear when setup already ran, so an unrelated failure is never auto-restarted', async () => {
    const { test, layer } = makeReviewRequiredWorld()
    await stopBothForReview(test)
    await answerOnAttemptA(test, false)
    await test.engine.requireSetup(WORKSPACE_A)

    const stateA = await Effect.runPromise(sessionSetupState(SESSION_A).pipe(Effect.provide(layer)))
    expect(stateA).toBe('clear')
  })

  it('settleSessionSetup adopts a sibling answer before an explicit Retry', async () => {
    const { test, layer } = makeReviewRequiredWorld()
    await stopBothForReview(test)
    await answerOnAttemptA(test, false)

    const settled = await Effect.runPromise(
      settleSessionSetup(SESSION_B).pipe(Effect.provide(layer)),
    )
    expect(settled?.setup.status).toBe('idle')
    expect(settled?.snapshot.definitions[0]?.review).toBe('disabled')
  })
})
