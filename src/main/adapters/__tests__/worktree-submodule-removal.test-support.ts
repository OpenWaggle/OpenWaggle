import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'vitest'
import { pruneSessionWorktree } from '../../services/git/session-worktree-prune'
import { removeGitWorktree, validateGitWorktreeRemoval } from '../git/worktree'
import { submoduleRemovalRefusal } from '../git/worktree-submodules'
import {
  addSubmodule,
  createHandoffRepository,
  git,
  gitAsTester,
} from './workspace-handoff-git.test-support'

/** Lets the test's own setup clone a submodule from a folder. */
export const FROM_A_FOLDER = ['-c', 'protocol.file.allow=always']
export const LOCK_ONLY = { force: true, lockOnly: true }

export interface RemovalFixture {
  readonly temporaryRoot: string
  readonly repository: string
  /** A worktree of `repository` on branch `other`, its submodules checked out. */
  readonly worktree: string
}

/** The host the tests' submodule remotes name: reserved, so it is never a real machine. */
export const NETWORK_HOST = 'example.test'

/**
 * A stand-in for `ssh` that runs the command Git sends (`git-upload-pack '<path>'`) on this
 * machine, whatever the host: with it, a remote at `ssh://example.test/<path>` is one Git reaches
 * over its SSH transport, and removal counts it as a remote on another machine (ADR 0060).
 */
export async function fakeSsh(temporaryRoot: string) {
  const script = path.join(temporaryRoot, 'fake-ssh')
  const body =
    '#!/bin/sh\n# Runs the remote command here; the last argument is the command.\nfor last; do :; done\nexec sh -c "$last"\n'
  await fs.writeFile(script, body, { mode: 0o755 })
  return script
}

/** Points `repository`'s `name` remote at `folder` through the stand-in SSH (`fakeSsh`). */
export async function viaNetwork(repository: string, name: string, folder: string, ssh: string) {
  await git(repository, ['remote', 'set-url', name, `ssh://${NETWORK_HOST}${folder}`])
  await git(repository, ['config', 'core.sshCommand', ssh])
  await git(repository, ['config', 'ssh.variant', 'simple'])
}

/**
 * Makes every checked-out submodule under `checkout`, at every depth, fetch its origin over the
 * stand-in SSH. The origin is the folder it was cloned from, its refs those the clone wrote, as
 * after a clone from a machine elsewhere.
 */
export async function submodulesViaNetwork(checkout: string, temporaryRoot: string) {
  const ssh = await fakeSsh(temporaryRoot)
  const listed = await git(checkout, ['submodule', 'foreach', '--quiet', '--recursive', 'pwd'])
  for (const folder of listed.split('\n').filter(Boolean)) {
    const url = await git(folder, ['remote', 'get-url', 'origin'])
    const origin = url.startsWith('file:') ? fileURLToPath(url) : path.resolve(folder, url)
    await viaNetwork(folder, 'origin', origin, ssh)
  }
}

/** A project with submodules `names`, each holding `lib.txt`, and a worktree with them checked out. */
export async function worktreeWithSubmodules(...names: string[]) {
  const { temporaryRoot, repository } = await createHandoffRepository()
  for (const name of names) await addSubmodule({ temporaryRoot, repository }, name)
  const worktree = path.join(temporaryRoot, 'worktree')
  await git(repository, ['worktree', 'add', '-b', 'other', worktree, 'HEAD'])
  await git(worktree, [...FROM_A_FOLDER, 'submodule', 'update', '--init', '--recursive'])
  await submodulesViaNetwork(worktree, temporaryRoot)
  const fixture: RemovalFixture = { temporaryRoot, repository, worktree }
  return fixture
}

/** A repository at `<temporaryRoot>/<name>-origin` with `lib.txt` committed, to clone from. */
export async function originRepository(temporaryRoot: string, name: string) {
  const created = path.join(temporaryRoot, `${name}-origin`)
  await git(temporaryRoot, ['init', '-b', 'main', created])
  await fs.writeFile(path.join(created, 'lib.txt'), 'one\n')
  await git(created, ['add', '.'])
  await gitAsTester(created, ['commit', '-m', 'one'])
  return created
}

/** Whether anything is at `target`, a dangling link included. */
export const exists = (target: string) =>
  fs.lstat(target).then(
    () => true,
    () => false,
  )

export const gitDirOf = (checkout: string) => git(checkout, ['rev-parse', '--absolute-git-dir'])

export function prune(fixture: RemovalFixture) {
  return pruneSessionWorktree(
    {
      sessionId: 'session-1',
      projectPath: fixture.repository,
      worktreePath: fixture.worktree,
      reason: 'delete',
    },
    {
      listWorktreeRefs: () =>
        Promise.resolve([{ sessionId: 'session-1', worktreePath: fixture.worktree }]),
      clearWorktree: () => Promise.resolve(),
    },
  )
}

/**
 * Remove and a lock-only force, the checks before them, Settings > Worktrees and the prune of a
 * Session's worktree all keep it, naming `sentence`, and every path in `held` is still there.
 */
export async function expectKept(fixture: RemovalFixture, sentence: string, held: string[]) {
  const { repository, worktree } = fixture
  for (const payload of [{}, LOCK_ONLY]) {
    const result = await removeGitWorktree(repository, { path: worktree, ...payload })
    expect(result).toMatchObject({ ok: false, code: 'dirty-worktree' })
    expect(result.message).toContain(sentence)
    const validated = await validateGitWorktreeRemoval(repository, { path: worktree, ...payload })
    expect(validated.message).toContain(sentence)
  }
  await expect(submoduleRemovalRefusal(worktree)).resolves.toContain(sentence)
  await expect(prune(fixture)).resolves.toMatchObject({ status: 'retained' })
  for (const target of [...held, worktree]) await expect(exists(target)).resolves.toBe(true)
}
