import { SessionId } from '@shared/types/brand'
import type { GitRunStackedActionResult } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionOutputRetryRepository } from '../../ports/session-output-retry-repository'
import type { SessionProjectionRepository } from '../../ports/session-projection-repository'
import type { SessionRepository } from '../../ports/session-repository'
import type { SessionResourceRepository } from '../../ports/session-resource-repository'
import { unusedGitSessionStore } from './git-host-test-services'

const mocks = vi.hoisted(() => ({
  verifySessionGitWorkingPath: vi.fn(),
  recordSessionGitOutputs: vi.fn(),
}))

// The Host's Session store is out of scope here; these are the calls Git work makes into it.
vi.mock('../session-git-outputs', () => ({
  verifySessionGitWorkingPath: mocks.verifySessionGitWorkingPath,
}))
vi.mock('../session-git-output-recording', () => ({
  recordSessionGitOutputs: mocks.recordSessionGitOutputs,
}))

const { recordStackedActionOutputsWhereOwned, verifySessionGitContext } =
  await import('../host-ui-git-session')

function run<A, E>(
  effect: Effect.Effect<
    A,
    E,
    | SessionProjectionRepository
    | SessionRepository
    | SessionOutputRetryRepository
    | SessionResourceRepository
  >,
) {
  // The calls into the Session store are the mocks above.
  return Effect.runPromise(Effect.provide(effect, unusedGitSessionStore()))
}

const SESSION = SessionId('session-a')
const OCCURRENCE = { nodeId: 'node-1', branchId: 'branch-1', createdAt: 1 }

describe('Session-scoped Git work in the Session Host', () => {
  beforeEach(() => {
    mocks.verifySessionGitWorkingPath.mockReset()
    mocks.recordSessionGitOutputs.mockReset()
  })

  it('checks in process whether the working path is the Session’s (ADR 0079)', async () => {
    mocks.verifySessionGitWorkingPath.mockReturnValue(
      Effect.succeed({ owned: true, occurrence: OCCURRENCE }),
    )

    await expect(run(verifySessionGitContext(SESSION, '/work/acme'))).resolves.toEqual({
      owned: true,
      occurrence: OCCURRENCE,
    })
    expect(mocks.verifySessionGitWorkingPath).toHaveBeenCalledWith(SESSION, '/work/acme')
  })

  it('records a stacked action’s commit and created request as Session Outputs', async () => {
    mocks.recordSessionGitOutputs.mockReturnValue(
      Effect.succeed({ commitOutput: { ok: true }, changeRequestOutput: { ok: true } }),
    )
    const result: GitRunStackedActionResult = {
      ok: true,
      action: 'commit_push_pr',
      branch: { status: 'unchanged', name: 'feature' },
      commit: { commitHash: 'abc123', summary: 'Fix' },
      changeRequest: {
        title: 'Fix',
        url: 'https://github.com/acme/app/pull/7',
        baseRef: 'main',
        headRef: 'feature',
        state: 'open',
      },
    }

    await expect(
      run(recordStackedActionOutputsWhereOwned(result, SESSION, OCCURRENCE)),
    ).resolves.toMatchObject({ commitOutput: { ok: true }, changeRequestOutput: { ok: true } })
    expect(mocks.recordSessionGitOutputs).toHaveBeenCalledWith(SESSION, {
      occurrence: OCCURRENCE,
      commit: { commitHash: 'abc123', summary: 'Fix' },
      changeRequest: { title: 'Fix', url: 'https://github.com/acme/app/pull/7' },
    })
  })

  it('reports a commit without a full hash instead of recording it', async () => {
    const result: GitRunStackedActionResult = {
      ok: true,
      action: 'commit',
      branch: { status: 'unchanged', name: 'feature' },
      commit: { commitHash: null, summary: 'Fix' },
      changeRequest: null,
    }

    await expect(
      run(recordStackedActionOutputsWhereOwned(result, SESSION, OCCURRENCE)),
    ).resolves.toMatchObject({ commitOutput: { ok: false, retryPersisted: false } })
    expect(mocks.recordSessionGitOutputs).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the recording fails',
      () => mocks.recordSessionGitOutputs.mockReturnValue(Effect.fail(new Error('Store gone'))),
    ],
    [
      'the recording dies',
      () => mocks.recordSessionGitOutputs.mockReturnValue(Effect.die(new Error('Store broke'))),
    ],
  ])(
    'keeps a successful push and request when %s, reporting the Outputs as unrecorded',
    async (_case, arrange) => {
      arrange()
      const result: GitRunStackedActionResult = {
        ok: true,
        action: 'commit_push_pr',
        branch: { status: 'unchanged', name: 'feature' },
        commit: { commitHash: 'abc123', summary: 'Fix' },
        changeRequest: {
          title: 'Fix',
          url: 'https://github.com/acme/app/pull/7',
          baseRef: 'main',
          headRef: 'feature',
          state: 'open',
        },
      }

      await expect(
        run(recordStackedActionOutputsWhereOwned(result, SESSION, OCCURRENCE)),
      ).resolves.toMatchObject({
        ok: true,
        changeRequest: { url: 'https://github.com/acme/app/pull/7' },
        commitOutput: { ok: false, retryPersisted: false },
        changeRequestOutput: { ok: false, retryPersisted: false },
      })
    },
  )
})
