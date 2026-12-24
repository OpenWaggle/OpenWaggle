import { execFile } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { turnCheckpointRef } from '@shared/utils/turn-checkpoint-ref'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deleteSessionTurnCheckpointRefs } from '../turn-checkpoint-refs'

const execFileAsync = promisify(execFile)
let repositoryPath: string | null = null

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', [...args], { cwd })
  return stdout
}

async function createRepository() {
  const repository = await mkdtemp(path.join(tmpdir(), 'openwaggle-checkpoint-refs-'))
  repositoryPath = repository
  await git(repository, ['init', '--initial-branch=main'])
  await git(repository, ['config', 'user.name', 'OpenWaggle Test'])
  await git(repository, ['config', 'user.email', 'openwaggle@example.test'])
  await writeFile(path.join(repository, 'seed.txt'), 'seed\n')
  await git(repository, ['add', '--all'])
  await git(repository, ['commit', '-m', 'Initial commit'])
  return repository
}

async function listOpenWaggleRefs(repository: string) {
  const stdout = await git(repository, ['for-each-ref', '--format=%(refname)', 'refs/openwaggle'])
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

afterEach(async () => {
  if (repositoryPath) await rm(repositoryPath, { recursive: true, force: true })
  repositoryPath = null
})

describe('deleteSessionTurnCheckpointRefs', { timeout: 15_000 }, () => {
  it("removes a session's anchor refs so its snapshot objects stop being reachable", async () => {
    /*
     * Anchor refs kept turn snapshots gc-safe on purpose, but the session death path only
     * deleted DB rows. Verified against real git that a ref in this namespace survives worktree
     * removal, branch deletion and `git gc --prune=now`, so every snapshot ever captured stayed
     * permanently reachable in the user's repository: unbounded .git growth with no way back.
     */
    const repository = await createRepository()
    const head = (await git(repository, ['rev-parse', 'HEAD'])).trim()
    await git(repository, ['update-ref', turnCheckpointRef('sess-doomed', 'turn-1'), head])
    await git(repository, ['update-ref', turnCheckpointRef('sess-doomed', 'turn-2'), head])
    await git(repository, ['update-ref', turnCheckpointRef('sess-keeper', 'turn-1'), head])

    await deleteSessionTurnCheckpointRefs(repository, 'sess-doomed')

    // Only the dead session's refs go; a live session's anchors must survive.
    expect(await listOpenWaggleRefs(repository)).toEqual([
      turnCheckpointRef('sess-keeper', 'turn-1'),
    ])
  })

  it('collects refs whose checkpoint rows were already pruned', async () => {
    // Deletes the namespace rather than a list of turn ids, so retention-pruned or
    // never-recorded refs cannot be left behind.
    const repository = await createRepository()
    const head = (await git(repository, ['rev-parse', 'HEAD'])).trim()
    await git(repository, ['update-ref', turnCheckpointRef('sess-1', 'unknown-turn'), head])

    await deleteSessionTurnCheckpointRefs(repository, 'sess-1')

    expect(await listOpenWaggleRefs(repository)).toEqual([])
  })

  it('does nothing when the session never captured a checkpoint', async () => {
    const repository = await createRepository()
    await expect(deleteSessionTurnCheckpointRefs(repository, 'sess-never-ran')).resolves.toEqual([])
  })

  it('completes deletion for a non-Git project with no checkpoint refs', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'openwaggle-checkpoint-refs-plain-'))
    repositoryPath = folder
    const beforeDelete = vi.fn(async () => undefined)

    await expect(
      deleteSessionTurnCheckpointRefs(folder, 'sess-plain', beforeDelete),
    ).resolves.toEqual([])
    expect(beforeDelete).toHaveBeenCalledWith([])
  })

  it('leaves the complete ref namespace intact when Git cannot prepare the atomic deletion', async () => {
    const repository = await createRepository()
    const head = (await git(repository, ['rev-parse', 'HEAD'])).trim()
    const first = turnCheckpointRef('sess-locked', 'turn-1')
    const second = turnCheckpointRef('sess-locked', 'turn-2')
    await git(repository, ['update-ref', first, head])
    await git(repository, ['update-ref', second, head])
    await writeFile(path.join(repository, '.git', `${first}.lock`), '')

    await expect(deleteSessionTurnCheckpointRefs(repository, 'sess-locked')).rejects.toThrow()
    expect(await listOpenWaggleRefs(repository)).toEqual([first, second])
  }, 15_000)

  /*
   * #634: a pending deletion failed at every Host start with only "Could not list turn checkpoint
   * refs for Session <id>." Git never ran there, so it wrote no stderr, and the failure dropped
   * why it did not run. Its project folder had gone, taking the refs with it.
   */
  it('finds no refs to delete when the project folder no longer exists', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'openwaggle-checkpoint-refs-gone-'))
    repositoryPath = parent
    const beforeDelete = vi.fn(async () => undefined)

    await expect(
      deleteSessionTurnCheckpointRefs(path.join(parent, 'moved-away'), 'sess-gone', beforeDelete),
    ).resolves.toEqual([])
    expect(beforeDelete).toHaveBeenCalledWith([])
  })

  /*
   * A removed worktree leaves a `.git` file naming its git directory. Git 2.53 says "not a git
   * repository: <git dir>" there and Git 2.56 "gitfile does not point to a valid repository".
   */
  it('finds no refs to delete behind a .git file naming a git directory that is gone', async () => {
    const folder = await mkdtemp(path.join(tmpdir(), 'openwaggle-checkpoint-refs-gitfile-'))
    repositoryPath = folder
    await writeFile(path.join(folder, '.git'), `gitdir: ${path.join(folder, 'gone')}\n`)

    await expect(deleteSessionTurnCheckpointRefs(folder, 'sess-gitfile')).resolves.toEqual([])
  })

  // Git 2.53 passes over a `.git` FIFO and finds no repository; Git 2.56 stops at it. Windows has
  // no FIFO in the file system.
  it.skipIf(process.platform === 'win32')(
    'finds no refs to delete behind a .git that is neither a file nor a folder',
    async () => {
      const folder = await mkdtemp(path.join(tmpdir(), 'openwaggle-checkpoint-refs-fifo-'))
      repositoryPath = folder
      await execFileAsync('mkfifo', [path.join(folder, '.git')])

      await expect(deleteSessionTurnCheckpointRefs(folder, 'sess-fifo')).resolves.toEqual([])
    },
  )

  // Runs on macOS and Linux as a user other than root: Windows has no mode bits to take away,
  // and root enters a folder whatever its mode.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'names why Git could not run in a project folder it may not enter',
    async () => {
      const repository = await createRepository()
      await chmod(repository, 0o000)
      try {
        await expect(deleteSessionTurnCheckpointRefs(repository, 'sess-shut')).rejects.toThrow(
          'Could not list turn checkpoint refs for Session sess-shut: Git could not run (EACCES).',
        )
      } finally {
        await chmod(repository, 0o700)
      }
    },
  )
})
