import { readdir, readFile, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../platform/platform-services'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { replaceLockFile, TAKEOVER_LOCK_STALE_MS, withTakeoverLock } from '../stale-lock-takeover'

function run<A>(effect: (fs: FileSystem.FileSystem) => Effect.Effect<A, unknown>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* effect(yield* FileSystem.FileSystem)
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

describe('taking over a stale lock file (ADR 0090)', () => {
  it('runs the takeover under a lock of its own, and removes it after', async () => {
    const folder = await temporaryTestDirectory('stale-lock-takeover-')
    const lock = path.join(folder, 'lock')

    const seen = await run((fs) =>
      withTakeoverLock(
        fs,
        lock,
        Date.now,
        Effect.promise(() => readdir(folder)),
      ),
    )

    expect(seen).toEqual(Option.some(['lock.takeover']))
    expect(await readdir(folder)).toEqual([])
  })

  it('answers none while another process takes the lock over', async () => {
    const folder = await temporaryTestDirectory('stale-lock-takeover-')
    const lock = path.join(folder, 'lock')
    await writeFile(`${lock}.takeover`, '1:other')
    let ran = false

    const outcome = await run((fs) =>
      withTakeoverLock(
        fs,
        lock,
        Date.now,
        Effect.sync(() => {
          ran = true
        }),
      ),
    )

    expect(Option.isNone(outcome)).toBe(true)
    expect(ran).toBe(false)
    expect(await readFile(`${lock}.takeover`, 'utf8')).toBe('1:other')
  })

  it('removes a takeover lock a crash left, so the next try takes it', async () => {
    const folder = await temporaryTestDirectory('stale-lock-takeover-')
    const lock = path.join(folder, 'lock')
    await writeFile(`${lock}.takeover`, '1:crashed')
    const old = new Date(Date.now() - TAKEOVER_LOCK_STALE_MS - 1_000)
    await utimes(`${lock}.takeover`, old, old)
    const take = (fs: FileSystem.FileSystem) =>
      withTakeoverLock(fs, lock, Date.now, Effect.succeed('took'))

    expect(Option.isNone(await run(take))).toBe(true)
    expect(await run(take)).toEqual(Option.some('took'))
  })

  // PR #640 review 2: a process killed between writing a lock's temporary file and placing it left
  // the file for good.
  it("removes the lock's temporary files a killed process left, and only those", async () => {
    const folder = await temporaryTestDirectory('stale-lock-takeover-')
    const lock = path.join(folder, 'lock')
    const left = `${lock}.0f8fad5b-d9cb-469f-a165-70867728950e.tmp`
    const writing = `${lock}.7c9e6679-7425-40de-944b-e07fc1f90ae7.tmp`
    const other = path.join(folder, 'other.0f8fad5b-d9cb-469f-a165-70867728950e.tmp')
    for (const file of [left, writing, other]) await writeFile(file, '1\n')
    const old = new Date(Date.now() - TAKEOVER_LOCK_STALE_MS - 1_000)
    await utimes(left, old, old)
    await utimes(other, old, old)

    await run((fs) => withTakeoverLock(fs, lock, Date.now, Effect.void))

    expect((await readdir(folder)).sort()).toEqual(
      [path.basename(writing), path.basename(other)].sort(),
    )
  })

  it('replaces a lock file in one step, leaving no temporary file', async () => {
    const folder = await temporaryTestDirectory('stale-lock-takeover-')
    const lock = path.join(folder, 'lock')
    await writeFile(lock, 'stale\n')

    await run((fs) => replaceLockFile(fs, lock, 'mine\n'))

    expect(await readFile(lock, 'utf8')).toBe('mine\n')
    expect(await readdir(folder)).toEqual(['lock'])
  })
})
