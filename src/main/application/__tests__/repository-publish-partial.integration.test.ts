import { rm } from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { type RepositoryPublishDeps, runRepositoryPublishOperation } from '../repository-publish'
import {
  initLocalGitRepo,
  makeFakePublishBackend,
  makeFakePublishDriver,
  makeTempDir,
  EXPECTED_ORIGIN,
} from './repository-publish.test-support'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

/* Partial outcomes (#702 story 68): the repository exists on the host, so the person is told exactly what is left. */
describe('repository publish partial failures (real Git)', () => {
  it('reports explicit partial failure when repository is created and remote added, but push fails', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-partial-')
    await initLocalGitRepo(repo)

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
              cloneUrl: 'https://github.com/mona/widgets.git',
              webUrl: 'https://github.com/mona/widgets',
              visibility: 'private',
            },
          }),
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )
    const invalidateCaches = vi.fn()
    const deps: RepositoryPublishDeps = {
      isDecidedHost: async () => true,
      pushBranch: async () => ({
        ok: false,
        message: 'remote: Permission to mona/widgets.git denied.',
      }),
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
      status: 'partial-failure',
      repository: { provider: 'github', host: 'github.com', owner: 'mona', repository: 'widgets' },
      webUrl: 'https://github.com/mona/widgets',
      cloneUrl: 'https://github.com/mona/widgets.git',
      remoteAdded: true,
      remoteName: 'origin',
      branch: 'main',
      stage: 'push',
      message: 'remote: Permission to mona/widgets.git denied.',
    })
    expect((await runGit(repo, ['remote', 'get-url', 'origin'])).stdout.trim()).toBe(
      'https://github.com/mona/widgets.git',
    )
    expect(invalidateCaches).toHaveBeenCalledWith(repo)
  })
  it('reports a remote-add partial failure naming the created repository when the remote name appeared meanwhile', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-race-')
    await initLocalGitRepo(repo)

    const backend = makeFakePublishBackend(
      [
        makeFakePublishDriver({
          id: 'github',
          // Someone adds `origin` between validation and the remote add.
          create: async () => {
            await runGit(repo, ['remote', 'add', 'origin', 'https://example.test/other.git'])
            return {
              ok: true,
              value: {
                repository: {
                  provider: 'github',
                  host: 'github.com',
                  owner: 'mona',
                  repository: 'widgets',
                },
                cloneUrl: 'https://github.com/mona/widgets.git',
                webUrl: 'https://github.com/mona/widgets',
                visibility: 'private',
              },
            }
          },
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )
    const pushBranch = vi.fn(async () => ({ ok: true, message: 'pushed' }))
    const deps: RepositoryPublishDeps = {
      isDecidedHost: async () => true,
      pushBranch,
      invalidateCaches: vi.fn(),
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

    expect(result).toMatchObject({
      status: 'partial-failure',
      stage: 'remote-add',
      remoteAdded: false,
      remoteName: 'origin',
      webUrl: 'https://github.com/mona/widgets',
      message: expect.stringMatching(/already exists/u),
    })
    expect(pushBranch).not.toHaveBeenCalled()
    expect((await runGit(repo, ['remote', 'get-url', 'origin'])).stdout.trim()).toBe(
      'https://example.test/other.git',
    )
  })

  it('reports a partial failure instead of crashing when the push throws', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-throw-')
    await initLocalGitRepo(repo)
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
              cloneUrl: 'https://github.com/mona/widgets.git',
              webUrl: 'https://github.com/mona/widgets',
              visibility: 'private',
            },
          }),
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )
    const deps: RepositoryPublishDeps = {
      isDecidedHost: async () => true,
      pushBranch: async () => {
        throw new Error('spawn git ENOENT')
      },
      invalidateCaches: vi.fn(),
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

    expect(result).toMatchObject({
      status: 'partial-failure',
      stage: 'push',
      remoteAdded: true,
      message: 'spawn git ENOENT',
    })
  })
})
