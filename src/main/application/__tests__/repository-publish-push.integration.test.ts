import { rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { RepositoryPublishRequest } from '@shared/types/repository-publish'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../../adapters/git/run-git'
import { type RepositoryPublishDeps, runRepositoryPublishOperation } from '../repository-publish'
import {
  creatingDriver,
  initLocalGitRepo,
  makeBareGitRemote,
  makeFakePublishBackend,
  makeTempDir,
  realPushBranch,
  routeCloneUrlToBare,
} from './repository-publish.test-support'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

const deps: RepositoryPublishDeps = {
  isDecidedHost: async () => true,
  pushBranch: realPushBranch,
  invalidateCaches: () => undefined,
}

async function git(repo: string, ...args: string[]) {
  return (await runGit(repo, args)).stdout.trim()
}

async function commit(repo: string, file: string) {
  await writeFile(path.join(repo, file), file, 'utf8')
  await runGit(repo, ['add', file])
  await runGit(repo, ['commit', '-m', file])
  return git(repo, 'rev-parse', 'HEAD')
}

/** The two calls the main process makes: `confirm` carries what `prepare` showed. */
async function prepareThenConfirm(
  backend: ReturnType<typeof makeFakePublishBackend>,
  request: RepositoryPublishRequest,
) {
  const prepared = await Effect.runPromise(
    runRepositoryPublishOperation({ action: 'prepare', request }, backend, deps),
  )
  if (!('expected' in prepared)) throw new Error('The publish was refused before confirmation.')
  return Effect.runPromise(
    runRepositoryPublishOperation(
      { action: 'confirm', request, expected: prepared.expected },
      backend,
      deps,
    ),
  )
}

function publish(
  repo: string,
  provider: 'github' | 'gitlab' | 'tanstack-source',
  host: string,
  cloneUrl: string,
  bare: string,
) {
  const backend = makeFakePublishBackend(
    [creatingDriver({ id: provider, host, cloneUrl })],
    [{ provider, host }],
  )
  const request = {
    projectPath: repo,
    provider,
    host,
    owner: 'mona',
    ownerKind: 'personal' as const,
    name: 'widgets',
    visibility: 'private' as const,
  }
  return routeCloneUrlToBare(repo, cloneUrl, bare).then(() => prepareThenConfirm(backend, request))
}

/* The push must land on the host the person chose, whatever the branch's own push config says. */
describe('repository publish pushes to exactly the chosen remote (real Git, real push)', () => {
  it.each([
    ['gitlab', 'gitlab.example.test', 'https://gitlab.example.test/mona/widgets.git', 'gitlab'],
    [
      'tanstack-source',
      'source.tanstack.com',
      'https://source.tanstack.com/@mona/widgets.git',
      'source',
    ],
  ] as const)(
    'sends main to the new %s remote, not to the origin the branch tracks',
    async (provider, host, cloneUrl, remoteName) => {
      const repo = await makeTempDir(tempDirs, 'ow-publish-tracked-')
      await initLocalGitRepo(repo)
      const origin = await makeBareGitRemote(tempDirs)
      const target = await makeBareGitRemote(tempDirs)
      await runGit(repo, ['remote', 'add', 'origin', origin])
      await runGit(repo, ['push', '-u', 'origin', 'main'])
      // Every place Git looks first for where a push goes names origin.
      await runGit(repo, ['config', 'branch.main.pushRemote', 'origin'])
      await runGit(repo, ['config', 'remote.pushDefault', 'origin'])
      const originTip = await git(origin, 'rev-parse', 'refs/heads/main')
      const head = await commit(repo, 'second.txt')

      const result = await publish(repo, provider, host, cloneUrl, target)

      expect(result).toMatchObject({ status: 'published', remoteName, branch: 'main' })
      expect(await git(target, 'rev-parse', 'refs/heads/main')).toBe(head)
      expect(await git(origin, 'rev-parse', 'refs/heads/main')).toBe(originTip)
      // A branch that already tracks origin keeps tracking it.
      expect(await git(repo, 'config', 'branch.main.remote')).toBe('origin')
      expect(await git(repo, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/main')
    },
  )

  it('sets the upstream to the new remote when the branch has none', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-untracked-')
    await initLocalGitRepo(repo)
    const target = await makeBareGitRemote(tempDirs)
    const head = await git(repo, 'rev-parse', 'HEAD')

    const result = await publish(
      repo,
      'github',
      'github.com',
      'https://github.com/mona/widgets.git',
      target,
    )

    expect(result).toMatchObject({ status: 'published', remoteName: 'origin' })
    expect(await git(target, 'rev-parse', 'refs/heads/main')).toBe(head)
    expect(await git(repo, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe('origin/main')
  })

  it('reports a push that the remote refuses as a partial failure naming the created repository', async () => {
    const repo = await makeTempDir(tempDirs, 'ow-publish-refused-')
    await initLocalGitRepo(repo)
    const target = await makeBareGitRemote(tempDirs)
    await writeFile(path.join(target, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', {
      mode: 0o755,
    })

    const result = await publish(
      repo,
      'github',
      'github.com',
      'https://github.com/mona/widgets.git',
      target,
    )

    expect(result).toMatchObject({
      status: 'partial-failure',
      stage: 'push',
      remoteAdded: true,
      remoteName: 'origin',
      repository: { owner: 'mona', repository: 'widgets' },
    })
    expect(await git(repo, 'config', 'remote.origin.url')).toBe(
      'https://github.com/mona/widgets.git',
    )
  })
})
