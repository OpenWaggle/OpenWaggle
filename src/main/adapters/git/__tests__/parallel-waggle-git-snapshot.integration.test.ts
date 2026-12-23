import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parallelWaggleSnapshotRef } from '@shared/utils/turn-checkpoint-ref'
import { afterEach, describe, expect, it } from 'vitest'
import { readParallelWaggleDiff, snapshotParallelWaggleWorkspace } from '../parallel-waggle-git'
import { deleteSessionTurnCheckpointRefs } from '../turn-checkpoint-refs'
import {
  createRepository,
  dirtyRepository,
  git,
  head,
  removeTemporaryFolders,
  SESSION_ID,
  temporaryFolder,
  TEST_TIMEOUT_MS,
  TOO_SMALL_CHARS,
  UNLIMITED_CHARS,
} from './parallel-waggle-git.test-support'

afterEach(removeTemporaryFolders)

describe('snapshotParallelWaggleWorkspace', { timeout: TEST_TIMEOUT_MS }, () => {
  it('commits the worktree on the base under the hidden ref', async () => {
    const { repository, baseCommit } = await dirtyRepository()
    const snapshot = await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit,
    })
    expect(snapshot).not.toBeNull()
    expect(snapshot?.hasChanges).toBe(true)
    expect(snapshot?.ref).toBe(parallelWaggleSnapshotRef(SESSION_ID))
    const commit = snapshot?.commit ?? ''
    expect(await git(repository, ['rev-parse', snapshot?.ref ?? ''])).toBe(commit)
    expect(await git(repository, ['rev-parse', `${commit}^`])).toBe(baseCommit)
    const files = (await git(repository, ['diff', '--name-only', baseCommit, commit]))
      .split('\n')
      .sort()
    expect(files).toEqual(['blob.bin', 'committed.txt', 'seed.txt', 'staged.txt', 'untracked.txt'])
    // The checkout itself is left as it was.
    expect(await git(repository, ['ls-files', 'untracked.txt'])).toBe('')
  })

  it('reports no changes for a clean checkout', async () => {
    const repository = await createRepository()
    const snapshot = await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit: await head(repository),
    })
    expect(snapshot?.hasChanges).toBe(false)
  })

  it('overwrites the ref on a second snapshot', async () => {
    const repository = await createRepository()
    const baseCommit = await head(repository)
    const first = await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit,
    })
    await writeFile(path.join(repository, 'later.txt'), 'later\n')
    const second = await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit,
    })
    expect(second?.commit).not.toBe(first?.commit)
    expect(second?.hasChanges).toBe(true)
    expect(await git(repository, ['rev-parse', parallelWaggleSnapshotRef(SESSION_ID)])).toBe(
      second?.commit,
    )
  })

  it('answers null for an unknown commit and a non-git folder', async () => {
    const repository = await createRepository()
    expect(
      await snapshotParallelWaggleWorkspace({
        workingPath: repository,
        sessionId: SESSION_ID,
        baseCommit: 'f'.repeat(40),
      }),
    ).toBeNull()
    expect(
      await snapshotParallelWaggleWorkspace({
        workingPath: await temporaryFolder(),
        sessionId: SESSION_ID,
        baseCommit: await head(repository),
      }),
    ).toBeNull()
  })

  it('keeps the objects after the source worktree is removed', async () => {
    const repository = await createRepository()
    const baseCommit = await head(repository)
    const container = await temporaryFolder()
    const worktree = path.join(container, 'attempt')
    await mkdir(container, { recursive: true })
    await git(repository, ['worktree', 'add', '--detach', worktree, baseCommit])
    await writeFile(path.join(worktree, 'attempt.txt'), 'made in the worktree\n')
    const snapshot = await snapshotParallelWaggleWorkspace({
      workingPath: worktree,
      sessionId: SESSION_ID,
      baseCommit,
    })
    expect(snapshot?.hasChanges).toBe(true)

    await git(repository, ['worktree', 'remove', '--force', worktree])

    const commit = snapshot?.commit ?? ''
    expect(await git(repository, ['cat-file', '-t', commit])).toBe('commit')
    expect(await git(repository, ['rev-parse', parallelWaggleSnapshotRef(SESSION_ID)])).toBe(commit)
    expect(await git(repository, ['show', `${commit}:attempt.txt`])).toBe('made in the worktree')
  })

  it("is deleted with the Session's turn checkpoint refs", async () => {
    const repository = await createRepository()
    const baseCommit = await head(repository)
    await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit,
    })
    await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: 'session-keeper',
      baseCommit,
    })

    await deleteSessionTurnCheckpointRefs(repository, SESSION_ID)

    const refs = await git(repository, ['for-each-ref', '--format=%(refname)', 'refs/openwaggle'])
    expect(refs).toBe(parallelWaggleSnapshotRef('session-keeper'))
  })
})

describe('readParallelWaggleDiff', { timeout: TEST_TIMEOUT_MS }, () => {
  async function snapshotOfDirtyRepository() {
    const { repository, baseCommit } = await dirtyRepository()
    const snapshot = await snapshotParallelWaggleWorkspace({
      workingPath: repository,
      sessionId: SESSION_ID,
      baseCommit,
    })
    return { repository, baseCommit, snapshotCommit: snapshot?.commit ?? '' }
  }

  it('reads the unified diff from the base to the snapshot', async () => {
    const { repository, baseCommit, snapshotCommit } = await snapshotOfDirtyRepository()
    const read = await readParallelWaggleDiff({
      projectPath: repository,
      baseCommit,
      snapshotCommit,
      maxChars: UNLIMITED_CHARS,
    })
    expect(read?.status).toBe('read')
    const text = read?.status === 'read' ? read.text : ''
    expect(text).toContain('diff --git a/untracked.txt b/untracked.txt')
    expect(text).toContain('+u1')
    expect(text).toContain('-two')
    expect(text).toContain('+TWO')
    expect(text).not.toContain('ignored.log')
  })

  it('answers too-large without reading a diff past the limit', async () => {
    const { repository, baseCommit, snapshotCommit } = await snapshotOfDirtyRepository()
    expect(
      await readParallelWaggleDiff({
        projectPath: repository,
        baseCommit,
        snapshotCommit,
        maxChars: TOO_SMALL_CHARS,
      }),
    ).toEqual({ status: 'too-large' })
  })

  it('reads a diff that is exactly at the limit', async () => {
    const { repository, baseCommit, snapshotCommit } = await snapshotOfDirtyRepository()
    const whole = await readParallelWaggleDiff({
      projectPath: repository,
      baseCommit,
      snapshotCommit,
      maxChars: UNLIMITED_CHARS,
    })
    const length = whole?.status === 'read' ? whole.text.length : 0
    expect(length).toBeGreaterThan(0)
    expect(
      await readParallelWaggleDiff({
        projectPath: repository,
        baseCommit,
        snapshotCommit,
        maxChars: length,
      }),
    ).toEqual(whole)
    expect(
      await readParallelWaggleDiff({
        projectPath: repository,
        baseCommit,
        snapshotCommit,
        maxChars: length - 1,
      }),
    ).toEqual({ status: 'too-large' })
  })

  it('answers null when Git fails', async () => {
    const repository = await createRepository()
    expect(
      await readParallelWaggleDiff({
        projectPath: repository,
        baseCommit: await head(repository),
        snapshotCommit: 'f'.repeat(40),
        maxChars: UNLIMITED_CHARS,
      }),
    ).toBeNull()
  })
})
