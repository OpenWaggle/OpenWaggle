import { SessionId } from '@shared/types/brand'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionResourceRepository } from '../../../ports/session-resource-repository'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'
import { offlineResolutionDeps, WORKING_PATH } from './source-control-test-deps'
import {
  SOURCE_PULL_7,
  SOURCE_REMOTE,
  SOURCE_REPOSITORY,
  sourceResolutionDeps,
  sourceSettingsAccess,
} from './source-working-tree.test-support'

/*
 * The inspector panel and the merge from the Session Summary for a TanStack Source request (#702
 * PR 5). sessionRequestContext read the working tree through resolveSourceControlProvider, null
 * for a provider without a CLI adapter, so both answered "No supported source control provider."
 */

const live = vi.hoisted(() => ({ deps: () => ({}) }))
vi.mock('../live-resolution-deps', () => ({
  createLiveSourceControlResolutionDeps: () => live.deps(),
}))
vi.mock('../project-root', () => ({ projectSettingsKey: async (path: string) => path }))
vi.mock('../source-control-runtime', () => ({
  sourceControlSettingsAccess: () => sourceSettingsAccess(),
}))
vi.mock('../../../adapters/git/run-git', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/git/run-git')>()
  return { ...real, runGit: async () => ({ code: 1, stdout: '', stderr: '' }) }
})
vi.mock('../../git/session-working-path', () => ({
  verifySessionWorkingPath: () => Effect.succeed(true),
  sessionFolderMissingSentence: () => Effect.succeed(null),
}))
vi.mock('../session-change-request-bindings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session-change-request-bindings')>()),
  sessionLinksMainFirst: () => Effect.succeed([]),
}))

const { loadSessionChangeRequestPanel } = await import('../session-change-requests')
const { mergeConfirmedSessionChangeRequest } = await import('../session-change-request-merge')
live.deps = sourceResolutionDeps

const SESSION = SessionId('session-source')
const PULL = detail({
  url: SOURCE_PULL_7,
  number: 7,
  headRef: 'feature',
  headCommit: 'c0ffee',
  repository: SOURCE_REPOSITORY,
})

/** The Session recorded the pull request as one of its Outputs, so it may inspect and merge it. */
const resources = fromPartial<SessionResourceRepository['Service']>({
  listPage: () => Effect.succeed(fromPartial({ resources: [] })),
  findByLocator: () => Effect.succeed(fromPartial({ isOutput: true, locator: SOURCE_PULL_7 })),
})

function run<A, E, R>(effect: Effect.Effect<A, E, R>) {
  const provided = Effect.provideService(effect, SessionResourceRepository, resources)
  // The Session and link stores the Effect also names are mocked away above.
  return Effect.runPromise(fromAny<Effect.Effect<A, E>, typeof provided>(provided))
}

function sourceDriver() {
  const runAction = vi.fn(async () => ok({ ...PULL, state: 'merged' as const }))
  configureChangeRequestDrivers(
    [
      fakeDriver(
        {
          id: 'tanstack-source',
          detail: async () => ok(PULL),
          list: async () => ok({ items: [PULL], nextCursor: null }),
          runAction,
        },
        { branchLookup: true },
      ),
    ],
    { ttlMs: 0 },
  )
  return { runAction }
}

afterEach(() => {
  configureChangeRequestDrivers(null)
})

describe('a Session working on a TanStack Source pull request', () => {
  it('opens the inspector panel on it', async () => {
    sourceDriver()

    const panel = await run(loadSessionChangeRequestPanel(SESSION, WORKING_PATH, SOURCE_PULL_7))

    expect(panel).toMatchObject({
      ok: true,
      snapshot: {
        provider: { id: 'tanstack-source', host: 'source.tanstack.com' },
        selected: { url: SOURCE_PULL_7, headRef: 'feature' },
      },
    })
  })

  it('merges it from the Session Summary, pinned to the head the person confirmed', async () => {
    const { runAction } = sourceDriver()

    const merged = await run(
      mergeConfirmedSessionChangeRequest(SESSION, WORKING_PATH, {
        url: SOURCE_PULL_7,
        method: 'squash',
        expectedHeadCommit: 'c0ffee',
      }),
    )

    expect(merged).toMatchObject({ ok: true, changeRequest: { state: 'merged' } })
    expect(runAction).toHaveBeenCalledWith(
      expect.objectContaining({ repository: SOURCE_REPOSITORY, number: 7 }),
      { action: 'merge', method: 'squash', expectedHeadCommit: 'c0ffee' },
    )
  })

  // Regression guard (#702 Round 1 review): when origin is an unsupported host and a secondary
  // remote matches the request URL, the inspector panel and merge still resolve that remote.
  it('opens the inspector panel and merges via a secondary remote when origin is unsupported', async () => {
    const { runAction } = sourceDriver()
    const unsupportedOrigin = { name: 'origin', url: 'https://example.invalid/other/repo.git' }
    live.deps = () =>
      offlineResolutionDeps({
        readPrimaryRemote: async () => unsupportedOrigin,
        readRemotes: async () => [unsupportedOrigin, { ...SOURCE_REMOTE, name: 'source' }],
      })

    try {
      const panel = await run(loadSessionChangeRequestPanel(SESSION, WORKING_PATH, SOURCE_PULL_7))
      expect(panel).toMatchObject({
        ok: true,
        snapshot: {
          provider: { id: 'tanstack-source', host: 'source.tanstack.com' },
          selected: { url: SOURCE_PULL_7, headRef: 'feature' },
        },
      })

      const merged = await run(
        mergeConfirmedSessionChangeRequest(SESSION, WORKING_PATH, {
          url: SOURCE_PULL_7,
          method: 'squash',
          expectedHeadCommit: 'c0ffee',
        }),
      )
      expect(merged).toMatchObject({ ok: true, changeRequest: { state: 'merged' } })
      expect(runAction).toHaveBeenCalledWith(
        expect.objectContaining({ repository: SOURCE_REPOSITORY, number: 7 }),
        { action: 'merge', method: 'squash', expectedHeadCommit: 'c0ffee' },
      )
    } finally {
      live.deps = sourceResolutionDeps
    }
  })
})
