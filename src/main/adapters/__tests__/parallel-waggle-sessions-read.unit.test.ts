import { SessionId } from '@shared/types/brand'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionDescendantRunRepository } from '../../ports/session-descendant-run-repository'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { readMemberFacts } from '../parallel-waggle-sessions-read'

const dispatch = vi.hoisted(() => vi.fn())
vi.mock('../../application/local-session-nested-command', () => ({
  dispatchNestedLocalSessionCommand: dispatch,
}))

const SESSION = SessionId('session-1')

function answer(workspace: { kind: string; lifecycleState: string; workingPath: string }) {
  dispatch.mockImplementation(
    (input: { payload: { request: { query: { operation: string } } } }) => {
      const { operation } = input.payload.request.query
      const outcome =
        operation === 'read'
          ? {
              operation,
              session: { archived: false, title: 'Opus 4', updatedAt: 5 },
              workspace: { workspaceId: 'workspace-1', ...workspace },
              runtime: { stateRevision: 1, activeRunId: null },
            }
          : operation === 'turns'
            ? { operation, turns: [] }
            : { operation, requests: [] }
      return Effect.succeed({
        contract: 'session-query-v2',
        response: { outcome },
      })
    },
  )
}

type Facts = Effect.Success<ReturnType<typeof readMemberFacts>>

/** The nested dispatcher is mocked, so the only services the read still asks for are provided. */
function facts() {
  const program = readMemberFacts(SESSION).pipe(
    Effect.provideService(
      SessionDescendantRunRepository,
      fromAny<typeof SessionDescendantRunRepository.Service, unknown>({
        listActive: () => Effect.succeed([]),
      }),
    ),
    Effect.provideService(
      SessionProjectionRepository,
      fromAny<typeof SessionProjectionRepository.Service, unknown>({
        getOptional: () => Effect.succeed(null),
      }),
    ),
  )
  return Effect.runPromise(fromAny<Effect.Effect<Facts>, typeof program>(program))
}

describe('the facts of a Parallel Waggle member read from its Workspace', () => {
  beforeEach(() => {
    dispatch.mockReset()
  })

  it.each([
    { kind: 'managed-worktree', state: 'ready', ready: true, path: '/worktrees/a1' },
    { kind: 'managed-worktree', state: 'pending', ready: false, path: '/worktrees/a1' },
    { kind: 'managed-worktree', state: 'materializing', ready: false, path: '/worktrees/a1' },
    { kind: 'local', state: 'ready', ready: false, path: null },
  ])(
    'reads a $kind Workspace that is $state as worktreeReady $ready',
    async ({ kind, state, ready, path }) => {
      answer({ kind, lifecycleState: state, workingPath: '/worktrees/a1' })

      const member = await facts()

      expect(member?.worktreeReady).toBe(ready)
      expect(member?.worktreePath).toBe(path)
    },
  )
})
