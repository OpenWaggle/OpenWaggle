import { rm } from 'node:fs/promises'
import type { RepositoryPublishRequest } from '@shared/types/repository-publish'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { type RepositoryPublishDeps, runRepositoryPublishOperation } from '../repository-publish'
import {
  creatingDriver,
  EXPECTED_ORIGIN,
  initLocalGitRepo,
  makeFakePublishBackend,
  makeFakePublishDriver,
  makeTempDir,
} from './repository-publish.test-support'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

const GITHUB_URL = 'https://github.com/mona/widgets.git'
const pushBranch = vi.fn(async () => ({ ok: true, message: 'pushed' }))
const deps: RepositoryPublishDeps = {
  isDecidedHost: async () => true,
  pushBranch,
  invalidateCaches: () => undefined,
}

function request(repo: string, overrides: Partial<RepositoryPublishRequest> = {}) {
  const base: RepositoryPublishRequest = {
    projectPath: repo,
    provider: 'github',
    host: 'github.com',
    owner: 'mona',
    ownerKind: 'personal',
    name: 'widgets',
    visibility: 'private',
  }
  return { ...base, ...overrides }
}

function run(
  action: 'prepare' | 'confirm',
  backend: ReturnType<typeof makeFakePublishBackend>,
  req: RepositoryPublishRequest,
) {
  const operation =
    action === 'prepare'
      ? ({ action, request: req } as const)
      : ({ action, request: req, expected: EXPECTED_ORIGIN } as const)
  return Effect.runPromise(runRepositoryPublishOperation(operation, backend, deps))
}

async function repoWithCommit() {
  const repo = await makeTempDir(tempDirs, 'ow-publish-validate-')
  await initLocalGitRepo(repo)
  return repo
}

const githubBackend = (cloneUrl: string | null, webUrl?: string | null) =>
  makeFakePublishBackend(
    [
      creatingDriver({
        id: 'github',
        host: 'github.com',
        cloneUrl,
        ...(webUrl === undefined ? {} : { webUrl }),
        owners: [
          { login: 'mona', label: 'mona', kind: 'personal' },
          { login: 'acme', label: 'acme', kind: 'organization' },
        ],
      }),
    ],
    [{ provider: 'github', host: 'github.com' }],
  )

describe('repository publish confirmation trust boundary (real Git)', () => {
  it.each([
    ['an owner the account does not have', { owner: 'someone-else' }],
    ['an owner kind that is not the listed one', { owner: 'acme', ownerKind: 'personal' as const }],
    [
      'a GitLab group owner on GitHub',
      { owner: 'acme', ownerKind: 'group' as const, namespaceId: 7 },
    ],
    ['a namespace the owner does not have', { namespaceId: 7 }],
  ])('refuses %s before anything is confirmed or created', async (_label, overrides) => {
    const repo = await repoWithCommit()
    const backend = githubBackend(GITHUB_URL)

    expect(await run('prepare', backend, request(repo, overrides))).toMatchObject({
      status: 'refused',
      code: 'invalid-input',
    })
    expect(await run('confirm', backend, request(repo, overrides))).toMatchObject({
      status: 'failed',
      code: 'invalid-input',
    })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
  })

  it('names the listed owner login and the upstream rule in the confirmation', async () => {
    const repo = await repoWithCommit()
    const prepared = await run(
      'prepare',
      githubBackend(GITHUB_URL),
      request(repo, { owner: 'MONA' }),
    )

    expect(prepared).toMatchObject({
      status: 'confirm',
      confirmation: {
        message: expect.stringContaining('mona/widgets'),
        detail: expect.stringMatching(/Owner: mona \(your account\)[\s\S]*Upstream: origin\/main/u),
      },
    })
  })

  it('says an existing upstream stays where it is', async () => {
    const repo = await repoWithCommit()
    await runGit(repo, ['remote', 'add', 'origin', '/nowhere.git'])
    await runGit(repo, ['config', 'branch.main.remote', 'origin'])
    await runGit(repo, ['config', 'branch.main.merge', 'refs/heads/main'])

    const prepared = await run('prepare', githubBackend(GITHUB_URL), request(repo))

    expect(prepared).toMatchObject({
      status: 'confirm',
      expected: { remoteName: 'github', upstream: 'origin/main' },
      confirmation: { detail: expect.stringContaining('Upstream: stays origin/main') },
    })
  })

  it('refuses a remote name Git would not accept before creating anything', async () => {
    const repo = await repoWithCommit()
    await runGit(repo, ['remote', 'add', 'origin', '/nowhere.git'])
    await runGit(repo, ['remote', 'add', 'github', '/nowhere-too.git'])
    const backend = makeFakePublishBackend(
      [makeFakePublishDriver({ id: 'github' })],
      [{ provider: 'github', host: 'widgets.lock' }],
    )

    expect(await run('prepare', backend, request(repo, { host: 'widgets.lock' }))).toMatchObject({
      status: 'refused',
      code: 'invalid-input',
      message: expect.stringContaining('widgets.lock'),
    })
  })
})

describe('repository publish when the host answers oddly (real Git)', () => {
  it('tells the person the host may have created the repository when the answer is lost', async () => {
    const repo = await repoWithCommit()
    const backend = makeFakePublishBackend(
      [
        makeFakePublishDriver({
          id: 'github',
          create: async () => ({ ok: false, code: 'unknown', message: 'Could not reach GitHub.' }),
        }),
      ],
      [{ provider: 'github', host: 'github.com' }],
    )

    const result = await run('confirm', backend, request(repo))

    expect(result).toMatchObject({
      status: 'failed',
      code: 'unknown',
      message: expect.stringMatching(
        /may have created mona\/widgets; check it before trying again/u,
      ),
    })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
  })

  it('reports a created repository with an unusable clone URL and keeps its web URL', async () => {
    const repo = await repoWithCommit()

    const result = await run('confirm', githubBackend(null), request(repo))

    expect(result).toMatchObject({
      status: 'partial-failure',
      stage: 'remote-add',
      remoteAdded: false,
      cloneUrl: null,
      webUrl: 'https://github.com/mona/widgets',
    })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
    expect(pushBranch).not.toHaveBeenCalled()
  })

  it('adds no remote when the host answers with a clone URL on another host', async () => {
    const repo = await repoWithCommit()

    const result = await run(
      'confirm',
      githubBackend('https://elsewhere.example.test/mona/widgets.git'),
      request(repo),
    )

    expect(result).toMatchObject({
      status: 'partial-failure',
      stage: 'remote-add',
      remoteAdded: false,
      message: expect.stringContaining('not a plain https URL'),
      // The host's URL is not offered to the person as a command to run.
      cloneUrl: null,
    })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
    expect(pushBranch).not.toHaveBeenCalled()
  })

  it('adds no remote when the clone URL carries credentials', async () => {
    const repo = await repoWithCommit()

    const result = await run(
      'confirm',
      githubBackend('https://mona:secret@github.com/mona/widgets.git'),
      request(repo),
    )

    expect(result).toMatchObject({ status: 'partial-failure', remoteAdded: false, cloneUrl: null })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
  })
})

describe('repository publish confirm against what prepare showed (real Git)', () => {
  it('refuses when an origin remote appeared after the confirmation and creates nothing', async () => {
    const repo = await repoWithCommit()
    const backend = githubBackend(GITHUB_URL)
    const prepared = await run('prepare', backend, request(repo))
    expect(prepared).toMatchObject({ status: 'confirm', expected: EXPECTED_ORIGIN })
    await runGit(repo, ['remote', 'add', 'origin', '/nowhere.git'])

    const result = await run('confirm', backend, request(repo))

    expect(result).toMatchObject({ status: 'failed', code: 'changed' })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('origin')
    expect(pushBranch).not.toHaveBeenCalled()
  })

  it('refuses when the branch changed after the confirmation', async () => {
    const repo = await repoWithCommit()
    const backend = githubBackend(GITHUB_URL)
    await runGit(repo, ['switch', '-c', 'feature'])

    const result = await run('confirm', backend, request(repo))

    expect(result).toMatchObject({ status: 'failed', code: 'changed' })
    expect((await runGit(repo, ['remote'])).stdout.trim()).toBe('')
  })
})
