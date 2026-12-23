import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createGitWorktree,
  listGitWorktrees,
  removeGitWorktree,
  validateGitWorktreeRemoval,
} from '../worktree'
import { inspectLinkedWorktree } from '../worktree-membership'
import {
  SESSION_WORKTREE_LOCK_REASON,
  ensureSessionWorktreeLocked,
  hasPersonLock,
  withoutSessionLock,
} from '../worktree-session-lock'

/*
 * A disk cleanup in another Session ran `git worktree remove` on a Queen's worktree because its
 * branch's PR was merged; every Run of that Session then failed. OpenWaggle now locks the
 * worktrees it makes, so Git itself refuses such a removal, and takes the lock off only in its
 * own removal path. Real Git, because the lock is Git's behaviour.
 */

const execFileAsync = promisify(execFile)
let temporaryRoot: string | null = null

afterEach(async () => {
  if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true })
  temporaryRoot = null
})

async function git(cwd: string, args: readonly string[]) {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args])
  return stdout
}

async function repository() {
  temporaryRoot = await realpath(await mkdtemp(join(tmpdir(), 'openwaggle-session-lock-')))
  const projectPath = join(temporaryRoot, 'project')
  await mkdir(projectPath)
  await git(projectPath, ['init', '-q', '--initial-branch=main'])
  await writeFile(join(projectPath, 'README.md'), 'initial\n')
  await git(projectPath, ['add', 'README.md'])
  await git(projectPath, [
    '-c',
    'user.name=OpenWaggle Test',
    '-c',
    'user.email=test@openwaggle.invalid',
    'commit',
    '-qm',
    'initial',
  ])
  return { projectPath, worktreePath: join(temporaryRoot, 'session-worktree') }
}

async function lockReasonOf(projectPath: string, worktreePath: string) {
  const listed = await git(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  const record = listed.split('\0\0').find((entry) => entry.includes(`worktree ${worktreePath}\0`))
  const field = record?.split('\0').find((entry) => entry.startsWith('locked'))
  return field === undefined ? null : field.replace(/^locked ?/u, '')
}

describe('Session worktree lock', () => {
  it('locks a new worktree so a plain git worktree remove refuses it', async () => {
    const { projectPath, worktreePath } = await repository()
    const created = await createGitWorktree(projectPath, {
      path: worktreePath,
      branch: 'ow/session-lock',
      baseRef: 'main',
    })
    expect(created.ok).toBe(true)
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)

    await expect(git(projectPath, ['worktree', 'remove', worktreePath])).rejects.toThrow(
      /OpenWaggle: a Session uses this worktree/u,
    )
    await expect(git(projectPath, ['worktree', 'remove', '--force', worktreePath])).rejects.toThrow(
      /locked/u,
    )
    expect(existsSync(worktreePath)).toBe(true)
    // The finished birth is a linked worktree, not one Git is still adding.
    await expect(inspectLinkedWorktree(projectPath, worktreePath)).resolves.toBe('linked')
  })

  it("is not a person's lock to Settings, and OpenWaggle's removal takes it off", async () => {
    const { projectPath, worktreePath } = await repository()
    await createGitWorktree(projectPath, {
      path: worktreePath,
      branch: 'ow/session-remove',
      baseRef: 'main',
    })

    const listed = await listGitWorktrees(projectPath)
    expect(listed.worktrees.find((entry) => entry.path === worktreePath)?.locked).toBeUndefined()
    await expect(
      validateGitWorktreeRemoval(projectPath, { path: worktreePath }),
    ).resolves.toMatchObject({ ok: true })
    await expect(removeGitWorktree(projectPath, { path: worktreePath })).resolves.toMatchObject({
      ok: true,
    })
    expect(existsSync(worktreePath)).toBe(false)
  })

  it('puts the lock back when Git refuses the removal', async () => {
    const { projectPath, worktreePath } = await repository()
    await createGitWorktree(projectPath, {
      path: worktreePath,
      branch: 'ow/session-dirty',
      baseRef: 'main',
    })
    await writeFile(join(worktreePath, 'README.md'), 'changed\n')

    const removed = await removeGitWorktree(projectPath, { path: worktreePath })

    expect(removed.ok).toBe(false)
    expect(existsSync(worktreePath)).toBe(true)
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)
  })

  it('recreates a locked worktree whose folder was deleted behind its back', async () => {
    const { projectPath, worktreePath } = await repository()
    const payload = { path: worktreePath, branch: 'ow/session-gone', baseRef: 'main' }
    await createGitWorktree(projectPath, payload)
    // Another deleted Session worktree, and one a person locked, which keeps its registration.
    const otherPath = `${worktreePath}-other`
    const personalPath = `${worktreePath}-personal`
    await createGitWorktree(projectPath, { ...payload, path: otherPath, branch: 'ow/other' })
    await git(projectPath, ['worktree', 'add', '-qb', 'ow/personal', personalPath])
    await git(projectPath, ['worktree', 'lock', '--reason', 'mine', personalPath])
    await Promise.all(
      [worktreePath, otherPath, personalPath].map((gone) =>
        rm(gone, { recursive: true, force: true }),
      ),
    )
    // Prune skips the locked registration, so a plain add at the path is refused.
    await git(projectPath, ['worktree', 'prune'])
    await expect(
      git(projectPath, ['worktree', 'add', worktreePath, 'ow/session-gone']),
    ).rejects.toThrow(/missing but locked/u)

    await expect(createGitWorktree(projectPath, payload)).resolves.toMatchObject({ ok: true })
    expect(await readFile(join(worktreePath, 'README.md'), 'utf8')).toBe('initial\n')
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)
    // The prune before the add cleared the other deleted Session worktree, as before the lock.
    const registered = await git(projectPath, ['worktree', 'list', '--porcelain'])
    expect(registered).not.toContain(otherPath)
    expect(await lockReasonOf(projectPath, personalPath)).toBe('mine')
  })

  it("locks an older unlocked worktree on its next Run, and leaves a person's lock alone", async () => {
    const { projectPath, worktreePath } = await repository()
    await git(projectPath, ['worktree', 'add', '-qb', 'ow/session-old', worktreePath])

    await ensureSessionWorktreeLocked(projectPath, worktreePath)
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)

    await git(projectPath, ['worktree', 'unlock', worktreePath])
    await git(projectPath, ['worktree', 'lock', '--reason', 'mine', worktreePath])
    await ensureSessionWorktreeLocked(projectPath, worktreePath)
    expect(await lockReasonOf(projectPath, worktreePath)).toBe('mine')
    await expect(removeGitWorktree(projectPath, { path: worktreePath })).resolves.toMatchObject({
      ok: false,
    })
    expect(await lockReasonOf(projectPath, worktreePath)).toBe('mine')
  })

  it("tells OpenWaggle's lock from a person's, and keeps its lock when a removal throws", async () => {
    const { projectPath, worktreePath } = await repository()
    // Given relative to the project, as Git (which runs there) reads it.
    await createGitWorktree(projectPath, {
      path: relative(projectPath, worktreePath),
      branch: 'ow/session-relative',
      baseRef: 'main',
    })
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)
    const gitDir = (await git(worktreePath, ['rev-parse', '--absolute-git-dir'])).trim()
    await expect(hasPersonLock(gitDir)).resolves.toBe(false)

    await expect(
      withoutSessionLock(projectPath, worktreePath, async () => {
        throw new Error('removal crashed')
      }),
    ).rejects.toThrow('removal crashed')
    expect(await lockReasonOf(projectPath, worktreePath)).toBe(SESSION_WORKTREE_LOCK_REASON)

    await git(projectPath, ['worktree', 'unlock', worktreePath])
    await git(projectPath, ['worktree', 'lock', '--reason', 'mine', worktreePath])
    await expect(hasPersonLock(gitDir)).resolves.toBe(true)
  })
})
