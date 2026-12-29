import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import {
  SessionWorktreeActions,
  type SessionWorktreeActionsShape,
} from '../../ports/session-worktree-actions'
import { dispatchNonHostUiLocalSessionCommand } from '../local-session-command-dispatcher'
import {
  caller,
  type LiveProfile,
  PROJECT_A,
  testLayer,
} from './local-session-command-search-authorization.test-support'

const payload = {
  contract: 'session-query-v2',
  request: {
    contractVersion: 2,
    requestId: 'worktrees-list',
    query: { operation: 'worktrees-list', projectPath: PROJECT_A },
  },
} as const satisfies LocalSessionCommandPayload

const OUTCOME = {
  operation: 'worktrees-list',
  projectPath: PROJECT_A,
  worktrees: [],
  problems: [],
} as const

function profile(capabilities: LiveProfile['capabilities']) {
  const live: LiveProfile = {
    capabilities,
    scope: { projectPaths: [PROJECT_A] },
    authorizationCeiling: 'yolo',
    revokedAt: null,
  }
  return live
}

function dispatch(liveProfile: LiveProfile, list: SessionWorktreeActionsShape['list']) {
  const actions = Layer.succeed(SessionWorktreeActions, {
    list,
    remove: () => Effect.die('Removing is not used in this test.'),
    recreate: () => Effect.die('Recreating is not used in this test.'),
  })
  const repository = { execute: () => Effect.die('The Session catalog holds no worktrees.') }
  return dispatchNonHostUiLocalSessionCommand({ caller, payload }).pipe(
    Effect.provide(Layer.merge(testLayer(liveProfile, repository), actions)),
  )
}

describe('Dispatching worktrees-list', () => {
  it('answers an authorized caller from the worktree actions', async () => {
    const list = vi.fn(() => Effect.succeed(OUTCOME))

    await expect(
      Effect.runPromise(dispatch(profile(['sessions:discover']), list)),
    ).resolves.toMatchObject({
      contract: 'session-query-v2',
      response: { requestId: 'worktrees-list', outcome: OUTCOME },
    })
    expect(list).toHaveBeenCalledOnce()
  })

  it('lists nothing for a caller without the capability', async () => {
    const list = vi.fn(() => Effect.succeed(OUTCOME))

    await expect(
      Effect.runPromise(dispatch(profile(['sessions:read']), list).pipe(Effect.flip)),
    ).resolves.toMatchObject({ code: 'capability_denied' })
    expect(list).not.toHaveBeenCalled()
  })

  it('withholds the list from a caller that lost the capability while it was read', async () => {
    const live = profile(['sessions:discover'])
    const list = vi.fn(() =>
      Effect.sync(() => {
        live.capabilities = ['sessions:read']
        return OUTCOME
      }),
    )

    await expect(Effect.runPromise(dispatch(live, list).pipe(Effect.flip))).resolves.toMatchObject({
      code: 'capability_denied',
    })
    expect(list).toHaveBeenCalledOnce()
  })
})
