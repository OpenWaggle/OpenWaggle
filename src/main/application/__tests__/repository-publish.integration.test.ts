import { rm } from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { type RepositoryPublishDeps, runRepositoryPublishOperation } from '../repository-publish'
import { choosePublishRemoteName } from '../repository-publish-git'
import {
  initLocalGitRepo,
  makeBareGitRemote,
  makeFakePublishBackend,
  makeFakePublishDriver,
  makeTempDir,
  EXPECTED_ORIGIN,
  realPushBranch,
  routeCloneUrlToBare,
} from './repository-publish.test-support'

const CLONE_URL = 'https://github.com/mona/widgets.git'
const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

describe('repository publish orchestration (real Git)', () => {
  it('picks origin when absent, provider name when origin exists, and host label as fallback', () => {
    expect(choosePublishRemoteName(new Set(), 'github', 'github.com')).toBe('origin')
    expect(choosePublishRemoteName(new Set(['origin']), 'github', 'github.com')).toBe('github')
    expect(choosePublishRemoteName(new Set(['origin']), 'gitlab', 'gitlab.example.test')).toBe(
      'gitlab',
    )
    expect(
      choosePublishRemoteName(new Set(['origin']), 'tanstack-source', 'source.tanstack.com'),
    ).toBe('source')
    expect(
      choosePublishRemoteName(new Set(['origin', 'gitlab']), 'gitlab', 'gitlab.example.test'),
    ).toBe('gitlab.example.test')
    expect(
      choosePublishRemoteName(
        new Set(['origin', 'gitlab', 'gitlab.example.test']),
        'gitlab',
        'gitlab.example.test',
      ),
    ).toBeNull()
  })

  it('refuses a non-Git folder, unborn repo with no commits, and detached HEAD', async () => {
    const backend = makeFakePublishBackend(
      [makeFakePublishDriver({ id: 'github' })],
      [{ provider: 'github', host: 'github.com' }],
    )

    const nonGit = await makeTempDir(tempDirs, 'ow-publish-nongit-')
    const nonGitRes = await Effect.runPromise(
      runRepositoryPublishOperation({ action: 'inspect', projectPath: nonGit }, backend),
    )
    expect(nonGitRes).toMatchObject({ status: 'unavailable', reason: 'not-git-repo' })

    const unborn = await makeTempDir(tempDirs, 'ow-publish-unborn-')
    await initLocalGitRepo(unborn, { withCommit: false })
    const unbornRes = await Effect.runPromise(
      runRepositoryPublishOperation({ action: 'inspect', projectPath: unborn }, backend),
    )
    expect(unbornRes).toMatchObject({ status: 'unavailable', reason: 'no-commits' })

    const detached = await makeTempDir(tempDirs, 'ow-publish-detached-')
    await initLocalGitRepo(detached)
    const rev = await runGit(detached, ['rev-parse', 'HEAD'])
    await runGit(detached, ['checkout', '--detach', rev.stdout.trim()])
    const detachedRes = await Effect.runPromise(
      runRepositoryPublishOperation({ action: 'inspect', projectPath: detached }, backend),
    )
    expect(detachedRes).toMatchObject({ status: 'unavailable', reason: 'detached-head' })
  })

  it('filters out hosts that already have a remote and selects secondary remote name', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-secondary-')
    await initLocalGitRepo(repo)
    await runGit(repo, ['remote', 'add', 'origin', 'https://github.com/mona/widgets.git'])

    const backend = makeFakePublishBackend(
      [makeFakePublishDriver({ id: 'github' }), makeFakePublishDriver({ id: 'gitlab' })],
      [
        { provider: 'github', host: 'github.com' },
        { provider: 'gitlab', host: 'gitlab.example.test' },
      ],
    )

    const inspected = await Effect.runPromise(
      runRepositoryPublishOperation(
        { action: 'inspect', projectPath: repo, includeOwners: false },
        backend,
      ),
    )

    expect(inspected).toMatchObject({
      status: 'ready',
      branch: 'main',
      hosts: [{ provider: 'gitlab', host: 'gitlab.example.test', remoteName: 'gitlab' }],
    })
  })

  it('leaves local Git untouched when provider repository creation fails', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-fail-')
    await initLocalGitRepo(repo)

    const backend = makeFakePublishBackend(
      [
        makeFakePublishDriver({
          id: 'github',
          create: async () => ({
            ok: false,
            code: 'rejected',
            message: 'Repository name already exists on this account.',
          }),
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )
    const invalidateCaches = vi.fn()
    const deps: RepositoryPublishDeps = {
      isDecidedHost: async () => true,
      pushBranch: vi.fn(async () => ({ ok: true, message: 'pushed' })),
      invalidateCaches,
    }

    const result = await Effect.runPromise(
      runRepositoryPublishOperation(
        {
          action: 'confirm',
          request: {
            projectPath: repo,
            provider: 'github',
            host: 'github.com',
            owner: 'mona',
            ownerKind: 'personal',
            name: 'widgets',
            visibility: 'private',
          },
          expected: EXPECTED_ORIGIN,
        },
        backend,
        deps,
      ),
    )

    expect(result).toEqual({
      status: 'failed',
      code: 'already-exists',
      message: 'Repository name already exists on this account.',
    })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
    expect(invalidateCaches).not.toHaveBeenCalled()
  })

  it('creates repository, adds origin remote, pushes branch to real bare remote, and invalidates caches', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-ok-')
    await initLocalGitRepo(repo)
    const bare = await makeBareGitRemote(tempDirs)
    await routeCloneUrlToBare(repo, CLONE_URL, bare)

    const backend = makeFakePublishBackend(
      [
        makeFakePublishDriver({
          id: 'github',
          create: async () => ({
            ok: true,
            value: {
              repository: {
                provider: 'github',
                host: 'github.com',
                owner: 'mona',
                repository: 'widgets',
              },
              cloneUrl: CLONE_URL,
              webUrl: 'https://github.com/mona/widgets',
              visibility: 'public',
            },
          }),
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )
    const invalidateCaches = vi.fn()
    const deps: RepositoryPublishDeps = {
      isDecidedHost: async () => true,
      pushBranch: realPushBranch,
      invalidateCaches,
    }
    const request = {
      projectPath: repo,
      provider: 'github' as const,
      host: 'github.com',
      owner: 'mona',
      ownerKind: 'personal' as const,
      name: 'widgets',
      visibility: 'public' as const,
    }

    const prepared = await Effect.runPromise(
      runRepositoryPublishOperation({ action: 'prepare', request }, backend, deps),
    )
    expect(prepared).toMatchObject({
      status: 'confirm',
      expected: EXPECTED_ORIGIN,
      confirmation: { detail: expect.stringMatching(/Visibility: Public/u) },
    })

    const result = await Effect.runPromise(
      runRepositoryPublishOperation(
        { action: 'confirm', request, expected: EXPECTED_ORIGIN },
        backend,
        deps,
      ),
    )
    expect(result).toEqual({
      status: 'published',
      repository: { provider: 'github', host: 'github.com', owner: 'mona', repository: 'widgets' },
      webUrl: 'https://github.com/mona/widgets',
      cloneUrl: CLONE_URL,
      remoteName: 'origin',
      branch: 'main',
      visibility: 'public',
    })
    expect((await runGit(repo, ['config', 'remote.origin.url'])).stdout.trim()).toBe(CLONE_URL)
    expect((await runGit(bare, ['rev-parse', 'refs/heads/main'])).code).toBe(0)
    expect(invalidateCaches).toHaveBeenCalledWith(repo)
  })
})
