import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { SessionProjectionRepository } from '../../ports/session-projection-repository'
import { SessionWorkspaceResourceRepository } from '../../ports/session-workspace-resource-repository'
import { raceHostUiRequestWithSignal } from '../host-ui-request-cancellation'
import { NoopActionRunServiceLayer } from './action-run-service-test-layer'
import { NoopTerminalServiceLayer } from './terminal-service-test-layer'
import { NoopWorkspacePreparationLayer } from './workspace-preparation-test-layer'

const { invalidateGitStatusCacheMock } = vi.hoisted(() => ({
  invalidateGitStatusCacheMock: vi.fn(),
}))

vi.mock('../../services/git-status-cache', () => ({
  invalidateGitStatusCache: invalidateGitStatusCacheMock,
}))

const { createHostUiWorktree } = await import('../host-ui-worktree-operation')

function layer(create: () => Promise<unknown>) {
  return Layer.mergeAll(
    NoopTerminalServiceLayer,
    NoopActionRunServiceLayer,
    NoopWorkspacePreparationLayer,
    Layer.succeed(
      SessionProjectionRepository,
      fromPartial({ resetWorktreeSetup: () => Effect.void }),
    ),
    Layer.succeed(SessionWorkspaceResourceRepository, fromPartial({})),
    Layer.succeed(
      GitWorktreeService,
      fromPartial<GitWorktreeService['Service']>({
        create: () => Effect.promise(create),
      }),
    ),
  )
}

/*
 * `git:worktrees:create` runs in the Session Host, which races each Host UI request against its
 * connection; the connection aborts when the desktop app quits or dies (ADR 0079). Once `git
 * worktree add` succeeded, the cache drop after it must still run.
 */
describe('worktree creation when the desktop app goes away mid-request', () => {
  it('drops the cached status of the new worktree and the project after the app left', async () => {
    const started = Promise.withResolvers<void>()
    const added = Promise.withResolvers<unknown>()
    const connection = new AbortController()
    const request = raceHostUiRequestWithSignal(
      createHostUiWorktree('/project', {
        path: '/worktrees/new',
        branch: 'ow/new',
        baseRef: 'main',
      }),
      connection.signal,
    ).pipe(
      Effect.provide(
        layer(() => {
          started.resolve()
          return added.promise
        }),
      ),
    )
    const sent = Effect.runPromise(request).then(
      () => 'answered',
      () => 'aborted',
    )

    await started.promise
    connection.abort(new Error('The desktop app closed its connection.'))
    added.resolve({ ok: true, message: 'Worktree created.', path: '/worktrees/new' })

    await expect(sent).resolves.toBe('aborted')
    expect(invalidateGitStatusCacheMock).toHaveBeenCalledWith('/worktrees/new')
    expect(invalidateGitStatusCacheMock).toHaveBeenCalledWith('/project')
  })
})
