import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WORKTREE_ACTIONS_UNAVAILABLE } from '../../adapters/git/workspace-handoff-module'
import { SessionWorktreeActions } from '../../ports/session-worktree-actions'
import { SessionWorktreeActionsLive } from '../session-worktree-action-access'
import { layer, workspace } from './session-worktree-actions.test-support'

const { loadWorkspaceHandoffMock } = vi.hoisted(() => ({ loadWorkspaceHandoffMock: vi.fn() }))

// The loader is the seam: a built app requires the Workspace handoff module here, a test imports
// the source the module is built from (workspace-handoff-module.unit.test.ts covers both).
vi.mock('../../adapters/git/workspace-handoff-module', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../adapters/git/workspace-handoff-module')>()),
  loadWorkspaceHandoff: loadWorkspaceHandoffMock,
}))

const RECREATE = {
  contractVersion: 2,
  requestId: 'request-1',
  idempotencyKey: 'key-1',
  command: { operation: 'worktree-recreate', sessionId: 'session-1' },
} as const

function recreate() {
  return Effect.gen(function* () {
    const actions = yield* SessionWorktreeActions
    return yield* actions.recreate(RECREATE)
  }).pipe(
    Effect.provide(
      SessionWorktreeActionsLive.pipe(Layer.provide(layer(workspace({ kind: 'local' })))),
    ),
  )
}

beforeEach(() => {
  loadWorkspaceHandoffMock.mockReset()
  loadWorkspaceHandoffMock.mockImplementation(
    () => import('../../adapters/git/workspace-handoff-api'),
  )
})

describe('the Hive worktree actions layer', () => {
  it('loads the actions when one runs, not when the layer is built', async () => {
    await Effect.runPromise(
      Effect.scoped(Layer.build(SessionWorktreeActionsLive.pipe(Layer.provide(layer())))),
    )
    expect(loadWorkspaceHandoffMock).not.toHaveBeenCalled()

    const response = await Effect.runPromise(recreate())

    expect(loadWorkspaceHandoffMock).toHaveBeenCalledOnce()
    expect(response.outcome).toMatchObject({
      operation: 'worktree-recreate',
      effect: 'rejected',
      code: 'session_not_in_managed_worktree',
    })
  })

  it('fails the action with what happened when the module cannot be loaded', async () => {
    const cause = new Error('Cannot find module workspace-handoff-module.js')
    loadWorkspaceHandoffMock.mockRejectedValue(cause)

    const error = await Effect.runPromise(Effect.flip(recreate()))

    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ message: WORKTREE_ACTIONS_UNAVAILABLE, cause })
  })
})
