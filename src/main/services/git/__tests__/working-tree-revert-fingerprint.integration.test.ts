import { stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { readRevertAllCandidate } from '../working-tree-revert'
import { createRepositoryWithWorktree } from './commit.test-harness'

it('tells apart two same-size edits of a changed file within the same millisecond', async () => {
  const { repository } = await createRepositoryWithWorktree()
  const seed = path.join(repository, 'seed.txt')
  await writeFile(seed, 'edit-1\n')
  const confirmed = await readRevertAllCandidate(repository)
  const before = await stat(seed)

  await writeFile(seed, 'edit-2\n')
  // The same mode and size, and the same whole millisecond: only the fraction differs.
  const wholeMs = Math.floor(before.mtimeMs)
  const fraction = before.mtimeMs - wholeMs === 0.5 ? 0.25 : 0.5
  await utimes(seed, before.atime, (wholeMs + fraction) / 1000)
  expect(Math.floor((await stat(seed)).mtimeMs)).toBe(wholeMs)

  const current = await readRevertAllCandidate(repository)
  expect(confirmed.fingerprint).not.toBeNull()
  expect(current.fingerprint).not.toBe(confirmed.fingerprint)
}, 60_000)
