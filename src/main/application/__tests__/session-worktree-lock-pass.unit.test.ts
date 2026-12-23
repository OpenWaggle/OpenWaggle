import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { GitWorktreeService, type GitWorktreeServiceShape } from '../../ports/git-worktree-service'
import {
  SessionWorkspaceResourceRepository,
  type SessionWorkspaceResourceRepositoryShape,
  type WorkspaceOccupant,
} from '../../ports/session-workspace-resource-repository'
import { lockOpenSessionWorktrees } from '../session-worktree-lock-pass'

function occupant(
  sessionId: string,
  workingPath: string,
  overrides: Partial<WorkspaceOccupant> & {
    readonly kind?: 'local' | 'managed-worktree'
    readonly lifecycleState?: string
  } = {},
) {
  const { kind = 'managed-worktree', lifecycleState = 'ready', ...rest } = overrides
  const value: WorkspaceOccupant = {
    sessionId,
    title: sessionId,
    archived: false,
    archivedAt: null,
    activeRun: false,
    sessionProjectPath: '/repo',
    workspace: { id: `ws-${workingPath}`, kind, workingPath, lifecycleState },
    ...rest,
  }
  return value
}

async function runPass(occupants: readonly WorkspaceOccupant[], isDraining = () => false) {
  const ensure = vi.fn(() => Effect.void)
  const layer = Layer.mergeAll(
    Layer.succeed(
      SessionWorkspaceResourceRepository,
      fromPartial<SessionWorkspaceResourceRepositoryShape>({
        listWorkspaceOccupants: () => Effect.succeed(occupants),
      }),
    ),
    Layer.succeed(
      GitWorktreeService,
      fromPartial<GitWorktreeServiceShape>({ ensureSessionWorktreeLocked: ensure }),
    ),
  )
  await Effect.runPromise(lockOpenSessionWorktrees(isDraining).pipe(Effect.provide(layer)))
  return ensure.mock.calls
}

describe('lockOpenSessionWorktrees', () => {
  it("locks each open Session's born managed worktree once, and nothing else", async () => {
    const calls = await runPass([
      occupant('queen', '/wt/queen'),
      // A Worker sharing the Queen's worktree: one lock for the folder.
      occupant('worker', '/wt/queen'),
      occupant('archived', '/wt/archived', { archived: true, archivedAt: 1 }),
      occupant('local', '/repo', { kind: 'local' }),
      occupant('pending', '/wt/pending', { lifecycleState: 'pending' }),
      occupant('chat', '/chats/a', { sessionProjectPath: null }),
      occupant('detached', '/wt/none', { workspace: null }),
    ])

    expect(calls).toEqual([['/repo', '/wt/queen']])
  })

  it('stops when the Host starts draining', async () => {
    const calls = await runPass([occupant('a', '/wt/a'), occupant('b', '/wt/b')], () => true)

    expect(calls).toEqual([])
  })
})
