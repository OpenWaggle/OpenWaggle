import { chmod, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { expect, it } from 'vitest'
import { readRevertAllCandidate, revertAllConfirmed } from '../working-tree-revert'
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

it('reverts a changed file whose change time alone moved, as a same-mode chmod moves it', async () => {
  const { repository } = await createRepositoryWithWorktree()
  const seed = path.join(repository, 'seed.txt')
  await writeFile(seed, 'edit-1\n')
  const confirmed = await readRevertAllCandidate(repository)
  const before = await stat(seed)

  await new Promise((settle) => setTimeout(settle, 20))
  await chmod(seed, before.mode)
  const after = await stat(seed)
  expect([after.mode, after.size, after.mtimeMs]).toEqual([
    before.mode,
    before.size,
    before.mtimeMs,
  ])
  expect(after.ctimeMs).not.toBe(before.ctimeMs)

  expect((await readRevertAllCandidate(repository)).fingerprint).toBe(confirmed.fingerprint)
  await expect(
    Effect.runPromise(revertAllConfirmed(repository, confirmed.fingerprint)),
  ).resolves.toMatchObject({ ok: true })
}, 60_000)
