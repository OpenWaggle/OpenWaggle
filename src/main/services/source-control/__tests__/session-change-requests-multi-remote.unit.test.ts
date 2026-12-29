import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import { SessionId } from '@shared/types/brand'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionResourceRepository } from '../../../ports/session-resource-repository'
import { configureChangeRequestDrivers } from '../change-request-service-runtime'
import { clearForkParentLookupsForTests } from '../fork-change-requests'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'
import { memoryAccess } from './source-control-settings-memory'
import { offlineResolutionDeps, WORKING_PATH } from './source-control-test-deps'
import {
  SOURCE_REMOTE,
  sourceResolutionDeps,
  sourceSettingsAccess,
} from './source-working-tree.test-support'

/*
 * Multi-remote and fork + upstream ownership regression guards for the Session Change request
 * inspector and merge path (#702 Round 2 review).
 */

const live = vi.hoisted(() => ({
  deps: () => ({}),
  access: () => ({}),
  branch: '',
}))
vi.mock('../live-resolution-deps', () => ({
  createLiveSourceControlResolutionDeps: () => live.deps(),
}))
vi.mock('../project-root', () => ({ projectSettingsKey: async (path: string) => path }))
vi.mock('../source-control-runtime', () => ({ sourceControlSettingsAccess: () => live.access() }))
vi.mock('../../../adapters/git/run-git', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/git/run-git')>()
  return {
    ...real,
    runGit: async (_cwd: string, args: readonly string[]) =>
      args.join(' ') === 'branch --show-current'
        ? { code: 0, stdout: live.branch ? `${live.branch}\n` : '', stderr: '' }
        : { code: 1, stdout: '', stderr: '' },
  }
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
live.access = sourceSettingsAccess

const SESSION = SessionId('session-multi-remote')

function run<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  resourceRepo: SessionResourceRepository['Service'],
) {
  const provided = Effect.provideService(effect, SessionResourceRepository, resourceRepo)
  return Effect.runPromise(fromAny<Effect.Effect<A, E>, typeof provided>(provided))
}

afterEach(() => {
  configureChangeRequestDrivers(null)
  clearForkParentLookupsForTests()
  live.deps = sourceResolutionDeps
  live.access = sourceSettingsAccess
  live.branch = ''
})

describe('session change request inspector and merge on multi-remote checkouts', () => {
  it('opens the inspector panel and merges a GitHub PR via a secondary remote alongside a Source origin', async () => {
    const githubRepo: SourceControlRepositoryIdentity = {
      provider: 'github',
      host: 'github.com',
      owner: 'acme',
      repository: 'app',
    }
    const githubUrl = 'https://github.com/acme/app/pull/9'
    const githubPull = detail({
      url: githubUrl,
      number: 9,
      headRef: 'feature',
      headCommit: 'beef42',
      repository: githubRepo,
    })
    const runAction = vi.fn(async () => ok({ ...githubPull, state: 'merged' as const }))
    const githubFindForBranch = vi.fn(async () => ({
      ok: false as const,
      code: 'no-change-request' as const,
      message: 'none',
    }))
    const sourceFindForBranch = vi.fn(async () => ({
      ok: false as const,
      code: 'no-change-request' as const,
      message: 'none',
    }))
    configureChangeRequestDrivers(
      [
        fakeDriver(
          {
            id: 'github',
            detail: async () => ok(githubPull),
            list: async () => ok({ items: [githubPull], nextCursor: null }),
            findForBranch: githubFindForBranch,
            runAction,
          },
          { branchLookup: true },
        ),
        fakeDriver(
          {
            id: 'tanstack-source',
            findForBranch: sourceFindForBranch,
          },
          { branchLookup: true },
        ),
      ],
      { ttlMs: 0 },
    )
    const githubRemote = { name: 'github', url: 'git@github.com:acme/app.git' }
    live.deps = () =>
      offlineResolutionDeps({
        readPrimaryRemote: async () => SOURCE_REMOTE,
        readRemotes: async () => [SOURCE_REMOTE, githubRemote],
      })
    live.branch = 'local-feature'
    const githubOutput = fromPartial<SessionResourceRepository['Service']>({
      listPage: () => Effect.succeed(fromPartial({ resources: [] })),
      findByLocator: () => Effect.succeed(fromPartial({ isOutput: true, locator: githubUrl })),
    })

    const panel = await run(
      loadSessionChangeRequestPanel(SESSION, WORKING_PATH, githubUrl),
      githubOutput,
    )
    expect(panel).toMatchObject({
      ok: true,
      snapshot: {
        provider: { id: 'github', host: 'github.com' },
        selected: { url: githubUrl, headRef: 'feature' },
      },
    })
    expect(githubFindForBranch).toHaveBeenCalledTimes(1)
    expect(sourceFindForBranch).not.toHaveBeenCalled()

    const merged = await run(
      mergeConfirmedSessionChangeRequest(SESSION, WORKING_PATH, {
        url: githubUrl,
        method: 'squash',
        expectedHeadCommit: 'beef42',
      }),
      githubOutput,
    )
    expect(merged).toMatchObject({ ok: true, changeRequest: { state: 'merged' } })
    expect(runAction).toHaveBeenCalledWith(
      expect.objectContaining({ repository: githubRepo, number: 9 }),
      { action: 'merge', method: 'squash', expectedHeadCommit: 'beef42' },
    )
  })

  it.each([
    ['warm fork binding', { 'github.com/alice/app': 'github.com/org/app' }],
    ['cold fork fallback', {}],
  ] as const)(
    'opens and merges an unlinked fork PR on upstream (%s)',
    async (_mode, rememberedForks) => {
      const upstreamRepo: SourceControlRepositoryIdentity = {
        provider: 'github',
        host: 'github.com',
        owner: 'org',
        repository: 'app',
      }
      const forkPrUrl = 'https://github.com/org/app/pull/5'
      const forkPull = detail({
        url: forkPrUrl,
        number: 5,
        headRef: 'fork-feature',
        headCommit: 'f00baa',
        repository: upstreamRepo,
      })
      const runAction = vi.fn(async () => ok({ ...forkPull, state: 'merged' as const }))
      const findForForkHead = vi.fn(async () => ok(forkPull))
      configureChangeRequestDrivers(
        [
          fakeDriver(
            {
              id: 'github',
              detail: async () => ok(forkPull),
              list: async () => ok({ items: [forkPull], nextCursor: null }),
              // Neither fork nor upstream returns a cross-repo fork PR from findForBranch.
              findForBranch: async () => ({
                ok: false as const,
                code: 'no-change-request' as const,
                message: 'none',
              }),
              forkParent: async (target) =>
                ok(
                  target.repository.owner === 'alice'
                    ? { found: true, parent: upstreamRepo }
                    : { found: false, parent: null },
                ),
              findForForkHead,
              runAction,
            },
            { branchLookup: true, forkLookups: true },
          ),
        ],
        { ttlMs: 0 },
      )
      const originRemote = { name: 'origin', url: 'git@github.com:alice/app.git' }
      const upstreamRemote = { name: 'upstream', url: 'git@github.com:org/app.git' }
      live.deps = () =>
        offlineResolutionDeps({
          readPrimaryRemote: async () => originRemote,
          readRemotes: async () => [originRemote, upstreamRemote],
        })
      live.access = () =>
        memoryAccess({ sourceControlChangeRequestRepositories: rememberedForks }).access
      live.branch = 'fork-feature'
      const noOutputs = fromPartial<SessionResourceRepository['Service']>({
        listPage: () => Effect.succeed(fromPartial({ resources: [] })),
        findByLocator: () => Effect.succeed(null),
      })

      const panel = await run(
        loadSessionChangeRequestPanel(SESSION, WORKING_PATH, forkPrUrl),
        noOutputs,
      )
      expect(panel).toMatchObject({
        ok: true,
        snapshot: {
          provider: { id: 'github', host: 'github.com' },
          selected: { url: forkPrUrl, headRef: 'fork-feature' },
        },
      })
      expect(findForForkHead).toHaveBeenCalledWith(
        expect.objectContaining({ repository: upstreamRepo }),
        expect.objectContaining({ ref: 'fork-feature', owner: 'alice', repository: 'alice/app' }),
      )

      const merged = await run(
        mergeConfirmedSessionChangeRequest(SESSION, WORKING_PATH, {
          url: forkPrUrl,
          method: 'squash',
          expectedHeadCommit: 'f00baa',
        }),
        noOutputs,
      )
      expect(merged).toMatchObject({ ok: true, changeRequest: { state: 'merged' } })
      expect(runAction).toHaveBeenCalledWith(
        expect.objectContaining({ repository: upstreamRepo, number: 5 }),
        { action: 'merge', method: 'squash', expectedHeadCommit: 'f00baa' },
      )
    },
  )
})
