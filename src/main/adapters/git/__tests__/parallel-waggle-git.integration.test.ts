import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parallelWaggleDiffStats, resolveParallelWaggleBase } from '../parallel-waggle-git'

import {
  createRepository,
  dirtyRepository,
  git,
  head,
  removeTemporaryFolders,
  temporaryFolder,
  TEST_TIMEOUT_MS,
} from './parallel-waggle-git.test-support'

afterEach(removeTemporaryFolders)

describe('resolveParallelWaggleBase', { timeout: TEST_TIMEOUT_MS }, () => {
  it('answers the full commit and the branch name', async () => {
    const repository = await createRepository()
    expect(await resolveParallelWaggleBase(repository)).toEqual({
      ref: 'main',
      commit: await head(repository),
    })
  })

  it('answers a null ref when HEAD is detached', async () => {
    const repository = await createRepository()
    const commit = await head(repository)
    await git(repository, ['checkout', '--detach', commit])
    expect(await resolveParallelWaggleBase(repository)).toEqual({ ref: null, commit })
  })

  it('answers null without a commit, without Git and for a missing folder', async () => {
    const empty = await temporaryFolder()
    await git(empty, ['init'])
    expect(await resolveParallelWaggleBase(empty)).toBeNull()
    expect(await resolveParallelWaggleBase(await temporaryFolder())).toBeNull()
    expect(await resolveParallelWaggleBase(path.join(empty, 'missing'))).toBeNull()
  })
})

describe('parallelWaggleDiffStats', { timeout: TEST_TIMEOUT_MS }, () => {
  it('counts committed, staged, unstaged, untracked and binary changes', async () => {
    const { repository, baseCommit } = await dirtyRepository()
    const indexBefore = await git(repository, ['diff', '--cached', '--name-only'])
    expect(await parallelWaggleDiffStats({ workingPath: repository, baseCommit })).toEqual({
      // committed 2, staged +2, seed +1 -1, untracked 3, binary 0
      additions: 8,
      deletions: 1,
      files: 5,
    })
    // The real index is untouched: the untracked file is still untracked.
    expect(await git(repository, ['diff', '--cached', '--name-only'])).toBe(indexBefore)
    expect(await git(repository, ['ls-files', 'untracked.txt'])).toBe('')
  })

  it('answers zero for a clean checkout', async () => {
    const repository = await createRepository()
    expect(
      await parallelWaggleDiffStats({
        workingPath: repository,
        baseCommit: await head(repository),
      }),
    ).toEqual({ additions: 0, deletions: 0, files: 0 })
  })

  it('answers null for an unknown commit, a non-git folder and a missing folder', async () => {
    const repository = await createRepository()
    const baseCommit = await head(repository)
    expect(
      await parallelWaggleDiffStats({ workingPath: repository, baseCommit: 'f'.repeat(40) }),
    ).toBeNull()
    expect(
      await parallelWaggleDiffStats({ workingPath: await temporaryFolder(), baseCommit }),
    ).toBeNull()
    expect(
      await parallelWaggleDiffStats({ workingPath: path.join(repository, 'missing'), baseCommit }),
    ).toBeNull()
  })
})
