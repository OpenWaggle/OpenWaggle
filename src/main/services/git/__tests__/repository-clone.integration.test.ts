import { access, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { RepositoryCloneProgress } from '@shared/types/repository-clone'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  git,
  page,
  repositories,
  SAME_REPOSITORY,
  workOnWith,
} from '../../../application/__tests__/change-request-work-on.test-support'
import { cancelRepositoryClone, cloneRepositoryWith } from '../repository-clone'
import { claimCloneDirectory, removeOwnedCloneDirectory } from '../repository-clone-directory'
import { inspectCloneDestination } from '../repository-clone-inspect'
import { listenGitHttpsServer } from './git-https-server.test-support'

const tempDirs: string[] = []
const servers: { close: () => Promise<void> }[] = []

async function makeTempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ow-repo-clone-'))
  tempDirs.push(dir)
  return dir
}

async function pathExists(target: string) {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map((server) => server.close()))
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const REPO: SourceControlRepositoryIdentity = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'widgets',
}

describe('cloneRepositoryWith over real HTTPS, atomic ownership and Work on this continuation', () => {
  it('clones over HTTPS with token in env only, reports progress, and flows into Work on this', async () => {
    const { root } = await repositories()
    const server = await listenGitHttpsServer(root)
    servers.push(server)
    vi.stubEnv('GIT_SSL_CAINFO', server.caFile)

    const parent = await makeTempDir()
    const token = 'ghp_live_clone_secret'
    const progressEvents: RepositoryCloneProgress[] = []

    const cloned = await cloneRepositoryWith(
      {
        operationId: 'clone-https-1',
        parentDirectory: parent,
        folderName: 'widgets',
        repository: { ...REPO, host: server.host },
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => ({
          credential: { host: server.host, token },
          credentialLabel: 'the token saved in Settings',
          missingHint: null,
        }),
        cloneUrl: () => server.url('origin.git'),
        onProgress: (progress) => progressEvents.push(progress),
      },
    )

    expect(cloned).toEqual({
      ok: true,
      projectPath: path.join(parent, 'widgets'),
      cloned: true,
    })
    expect(server.passwords.length).toBeGreaterThan(0)
    expect(server.passwords.every((password) => password === token)).toBe(true)
    expect(progressEvents.some((event) => event.phase === 'starting')).toBe(true)
    expect(progressEvents.every((event) => !event.message.includes(token))).toBe(true)

    const { call, created } = workOnWith(page(path.join(parent, 'widgets'), SAME_REPOSITORY), {
      gitSignIn: { credential: { host: server.host, token }, advice: null },
    })
    expect(await call()).toMatchObject({
      status: 'started',
      projectPath: path.join(parent, 'widgets'),
      branch: 'feature',
      pushesToRequest: true,
    })
    expect(created[0]?.projectPath).toBe(path.join(parent, 'widgets'))
  })

  it('refuses concurrent clones to the same destination and never deletes raced pre-existing folders', async () => {
    const parent = await makeTempDir()
    const target = path.join(parent, 'raced')
    const keepFile = path.join(target, 'keep.txt')

    // Race: target directory appears AFTER inspect returns ready and BEFORE atomic claim.
    const raced = await cloneRepositoryWith(
      {
        operationId: 'clone-race-1',
        parentDirectory: parent,
        folderName: 'raced',
        repository: REPO,
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => {
          await mkdir(target)
          await writeFile(keepFile, 'precious data')
          return { credential: null, credentialLabel: null, missingHint: null }
        },
        cloneUrl: () => 'https://github.com/acme/widgets.git',
        onProgress: () => undefined,
        removeOwnedDirectory: async () => {
          throw new Error('removeOwnedDirectory must not run when claim fails with already-exists')
        },
      },
    )
    expect(raced).toMatchObject({ ok: false, code: 'folder-exists' })
    expect(await pathExists(keepFile)).toBe(true)

    // Concurrent clone to the exact same destination path is refused immediately.
    let releaseFirstSignIn: () => void = () => undefined
    const signInStarted = Promise.withResolvers<void>()
    const first = cloneRepositoryWith(
      {
        operationId: 'clone-concurrent-1',
        parentDirectory: parent,
        folderName: 'shared-dest',
        repository: REPO,
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => {
          signInStarted.resolve()
          await new Promise<void>((resolve) => {
            releaseFirstSignIn = resolve
          })
          return { credential: null, credentialLabel: null, missingHint: null }
        },
        cloneUrl: () => 'file:///nonexistent/bare.git',
        onProgress: () => undefined,
      },
    )
    await signInStarted.promise
    const second = await cloneRepositoryWith(
      {
        operationId: 'clone-concurrent-2',
        parentDirectory: parent,
        folderName: 'shared-dest',
        repository: REPO,
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => ({ credential: null, credentialLabel: null, missingHint: null }),
        cloneUrl: () => 'file:///nonexistent/bare.git',
        onProgress: () => undefined,
      },
    )
    expect(second).toMatchObject({
      ok: false,
      code: 'folder-exists',
      message: expect.stringContaining('already in progress'),
    })
    cancelRepositoryClone('clone-concurrent-1')
    releaseFirstSignIn()
    expect(await first).toMatchObject({ ok: false, code: 'cancelled' })
  })

  it('cleans up its own owned failed directory and refuses to remove a swapped symlink or different inode', async () => {
    const parent = await makeTempDir()
    const target = path.join(parent, 'partial')

    const failed = await cloneRepositoryWith(
      {
        operationId: 'clone-fail-1',
        parentDirectory: parent,
        folderName: 'partial',
        repository: REPO,
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => ({ credential: null, credentialLabel: null, missingHint: null }),
        cloneUrl: () => 'file:///nonexistent/bare.git',
        onProgress: () => undefined,
      },
    )
    expect(failed.ok).toBe(false)
    expect(await pathExists(target)).toBe(false)

    // Swapping an owned directory with a symlink to another folder must not delete the symlink target.
    const ownedPath = path.join(parent, 'owned-dir')
    const claimed = await claimCloneDirectory(ownedPath)
    expect(claimed.ok).toBe(true)
    if (!claimed.ok) return
    const victimDir = path.join(parent, 'victim')
    await mkdir(victimDir)
    await writeFile(path.join(victimDir, 'safe.txt'), 'safe')
    await rm(ownedPath, { recursive: true, force: true })
    await symlink(victimDir, ownedPath)
    await removeOwnedCloneDirectory(claimed.directory)
    expect(await pathExists(path.join(victimDir, 'safe.txt'))).toBe(true)

    // Missing inode (`ino: null`) must fail closed and refuse deletion.
    const noInoPath = path.join(parent, 'no-ino-dir')
    await mkdir(noInoPath)
    await writeFile(path.join(noInoPath, 'keep.txt'), 'keep')
    await removeOwnedCloneDirectory({ fullPath: noInoPath, dev: 0n, ino: null })
    expect(await pathExists(path.join(noInoPath, 'keep.txt'))).toBe(true)
  })

  it('refuses concurrent inspect and cloneRepositoryWith even after .git and origin exist mid-clone', async () => {
    const parent = await makeTempDir()
    const target = path.join(parent, 'mid-clone')
    const gitReady = Promise.withResolvers<void>()
    let releaseFirst: () => void = () => undefined

    const first = cloneRepositoryWith(
      {
        operationId: 'clone-mid-1',
        parentDirectory: parent,
        folderName: 'mid-clone',
        repository: REPO,
      },
      {
        inspect: inspectCloneDestination,
        resolveSignIn: async () => {
          // Simulate a half-cloned directory where `git clone` has already written `.git` + `origin`.
          await mkdir(target)
          await git(target, ['init'])
          await git(target, ['remote', 'add', 'origin', 'https://github.com/acme/widgets.git'])
          gitReady.resolve()
          await new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
          return { credential: null, credentialLabel: null, missingHint: null }
        },
        cloneUrl: () => 'file:///nonexistent/bare.git',
        onProgress: () => undefined,
      },
    )

    await gitReady.promise

    // 1. Live inspect must report occupied (in-flight), never existing-clone.
    expect(
      await inspectCloneDestination({
        parentDirectory: parent,
        folderName: 'mid-clone',
        repository: REPO,
      }),
    ).toMatchObject({
      status: 'occupied',
      fullPath: target,
      reason: expect.stringContaining('already in progress'),
    })

    // 2. Concurrent cloneRepositoryWith must refuse before adopting even if inspect returns existing-clone.
    expect(
      await cloneRepositoryWith(
        {
          operationId: 'clone-mid-2',
          parentDirectory: parent,
          folderName: 'mid-clone',
          repository: REPO,
        },
        {
          inspect: async () => ({ status: 'existing-clone', fullPath: target }),
          resolveSignIn: async () => ({
            credential: null,
            credentialLabel: null,
            missingHint: null,
          }),
          cloneUrl: () => 'file:///nonexistent/bare.git',
          onProgress: () => undefined,
        },
      ),
    ).toMatchObject({
      ok: false,
      code: 'folder-exists',
      message: expect.stringContaining('already in progress'),
    })

    cancelRepositoryClone('clone-mid-1')
    releaseFirst()
    expect(await first).toMatchObject({ ok: false, code: 'cancelled' })
  })
})
