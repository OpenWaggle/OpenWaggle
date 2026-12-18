/**
 * Creating a secret where the file system has no hard links (ADR 0090): the final name only ever
 * holds a whole file and is never replaced. A crash while the fallback wrote the final name in
 * place left a short Host key, which loses every secret it sealed (#640 review).
 */
import { mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { isAlreadyExists } from '../../../platform/platform-file-errors'
import {
  installFileSystemOverrides,
  nodePlatformServices,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeOwnerFileSecretStore, SECRETS_DIRECTORY_NAME } from '../owner-file-secret-store'
import { PLACEMENT_LOCK_STALE_MS, placeNewFile } from '../secret-file-placement'
import { readTargetHalfWayThroughWrites, refuseLinks } from './no-hard-links'

const KEY_FILE = 'host-secret-key.bin'
const encode = (text: string) => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

async function storeIn(stateRoot: string) {
  return run(makeOwnerFileSecretStore(stateRoot).pipe(Effect.provide(PlatformServicesLive)))
}

/** A store whose folder holds a lock file another process left beside the Host key. */
async function storeWithLock(token: string) {
  const store = await storeIn(await temporaryTestDirectory('secret-placement-'))
  await mkdir(store.directory, { recursive: true })
  const lock = path.join(store.directory, `${KEY_FILE}.lock`)
  await writeFile(lock, token)
  return { store, lock }
}

afterEach(restoreNodePlatformServices)

describe('creating a secret without hard links (ADR 0090)', () => {
  it('never shows part of the secret under its name', async () => {
    const stateRoot = await temporaryTestDirectory('secret-placement-')
    const target = path.join(stateRoot, SECRETS_DIRECTORY_NAME, KEY_FILE)
    const { seen } = readTargetHalfWayThroughWrites(target)
    const store = await storeIn(stateRoot)

    await run(store.create('host-secret-key', encode('a whole key')))

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((text) => text !== undefined && text !== 'a whole key')).toEqual([])
    expect(await readFile(target, 'utf8')).toBe('a whole key')
  })

  it('leaves no file under its name when it stops between the write and the placing', async () => {
    let renameStarted: () => void = () => undefined
    const renaming = new Promise<void>((resolve) => {
      renameStarted = resolve
    })
    installFileSystemOverrides({
      ...refuseLinks,
      rename: () => Effect.sync(() => renameStarted()).pipe(Effect.andThen(Effect.never)),
    })
    const store = await storeIn(await temporaryTestDirectory('secret-placement-'))

    const create = Effect.runFork(store.create('host-secret-key', encode('key')))
    await renaming
    await run(Fiber.interrupt(create))

    // The temporary file and the lock are cleaned up, and nothing is under the name.
    expect(await readdir(store.directory)).toEqual([])
  })

  it('gives the name to one of two creates at once, and both read its value', async () => {
    installFileSystemOverrides((node) => ({
      ...refuseLinks,
      // Slow enough that the second create checks the name while the first places its file.
      rename: (from, to) => Effect.sleep(30).pipe(Effect.andThen(node.rename(from, to))),
    }))
    const store = await storeIn(await temporaryTestDirectory('secret-placement-'))

    const outcomes = await Promise.all(
      ['first', 'second'].map((value) =>
        run(
          store.create('host-secret-key', encode(value)).pipe(
            Effect.as('created'),
            Effect.catchTag('SecretAlreadyExistsError', () => Effect.succeed('exists')),
          ),
        ),
      ),
    )

    expect(outcomes.toSorted()).toEqual(['created', 'exists'])
    const winner = outcomes[0] === 'created' ? 'first' : 'second'
    expect(Option.map(await run(store.get('host-secret-key')), decode)).toEqual(Option.some(winner))
    expect(await readdir(store.directory)).toEqual([KEY_FILE])
  })

  it('takes over a lock a crash left once it is stale', async () => {
    installFileSystemOverrides(refuseLinks)
    const { store, lock } = await storeWithLock('4242:left-by-a-crash')
    const staleAt = new Date(Date.now() - PLACEMENT_LOCK_STALE_MS - 1_000)
    await utimes(lock, staleAt, staleAt)

    await run(store.create('host-secret-key', encode('key')))

    expect(await readdir(store.directory)).toEqual([KEY_FILE])
  })

  it('waits for a lock another process holds and keeps the secret it placed', async () => {
    installFileSystemOverrides(refuseLinks)
    const { store, lock } = await storeWithLock('4242:held')

    const create = run(store.create('host-secret-key', encode('mine')).pipe(Effect.flip))
    // The other process places its secret, then releases its lock.
    await writeFile(path.join(store.directory, KEY_FILE), 'theirs')
    await rm(lock)

    expect((await create)._tag).toBe('SecretAlreadyExistsError')
    expect(await readFile(path.join(store.directory, KEY_FILE), 'utf8')).toBe('theirs')
  })

  // PR #640 review: moving the stale lock aside left its name free, and a third writer took it
  // there while the writer that moved it put the live lock back: both placed, the second over the
  // first one's secret.
  it('never lets a third writer place while a stale lock is taken over', async () => {
    const folder = await temporaryTestDirectory('secret-placement-')
    const target = path.join(folder, KEY_FILE)
    const lock = `${target}.lock`
    await writeFile(lock, '4242:left-by-a-crash')
    const staleAt = new Date(Date.now() - PLACEMENT_LOCK_STALE_MS - 1_000)
    await utimes(lock, staleAt, staleAt)
    const node = Context.get(nodePlatformServices(), FileSystem.FileSystem)
    const withoutLinks = (overrides: Partial<FileSystem.FileSystem>) =>
      FileSystem.makeNoop({ ...node, ...refuseLinks, ...overrides })
    const place = async (fs: FileSystem.FileSystem, value: string) => {
      const temporary = path.join(folder, `${value}.tmp`)
      await writeFile(temporary, value)
      return run(
        placeNewFile(fs, temporary, target).pipe(
          Effect.as('placed'),
          Effect.catchIf(isAlreadyExists, () => Effect.succeed('exists')),
          Effect.ensuring(node.remove(temporary).pipe(Effect.ignore)),
        ),
      )
    }
    const { promise: firstInside, resolve: enterFirst } = Promise.withResolvers<void>()
    const { promise: gate, resolve: openGate } = Promise.withResolvers<void>()
    // The first writer holds the lock and has found the name free; it waits there.
    const first = withoutLinks({
      exists: (file) =>
        Effect.tap(node.exists(file), () =>
          file === target
            ? Effect.promise(async () => {
                enterFirst()
                await gate
              })
            : Effect.void,
        ),
    })
    let firstPlacing: Promise<string> | undefined
    let thirdPlaced: string | undefined
    let lockReads = 0
    // The second writer judged the crashed lock stale; the first takes it over before it acts,
    // and a third writer tries as soon as the second moves the lock's name.
    const second = withoutLinks({
      readFileString: (file, encoding) =>
        Effect.tap(node.readFileString(file, encoding), () =>
          file !== lock
            ? Effect.void
            : Effect.promise(async () => {
                lockReads += 1
                if (lockReads === 1) {
                  firstPlacing = place(first, 'first')
                  await firstInside
                } else openGate()
              }),
        ),
      rename: (from, to) =>
        Effect.andThen(
          (from !== lock && to !== lock) || thirdPlaced !== undefined
            ? Effect.void
            : Effect.promise(async () => {
                thirdPlaced = await place(withoutLinks({}), 'third')
                openGate()
              }),
          node.rename(from, to),
        ),
    })

    const secondPlaced = await place(second, 'second')
    const outcomes = [await firstPlacing, secondPlaced, thirdPlaced ?? (await place(node, 'third'))]

    expect(outcomes).toEqual(['placed', 'exists', 'exists'])
    expect(await readFile(target, 'utf8')).toBe('first')
    expect(await readdir(folder)).toEqual([KEY_FILE])
  })

  // PR #640 review 2: the takeover must replace the stale lock in one step; removing it first
  // left its name free, and a third writer took the lock before the rename put this one's over it.
  it("never frees the lock's name while it replaces a stale lock", async () => {
    let lock = ''
    const thirdTookLock: boolean[] = []
    // Just before each rename of the lock's name, a third writer makes its first move.
    installFileSystemOverrides((node) => ({
      ...refuseLinks,
      rename: (from, to) =>
        Effect.andThen(
          from !== lock && to !== lock
            ? Effect.void
            : Effect.promise(async () => {
                thirdTookLock.push(
                  await writeFile(lock, '7777:third', { flag: 'wx' }).then(
                    () => true,
                    () => false,
                  ),
                )
              }),
          node.rename(from, to),
        ),
    }))
    const left = await storeWithLock('4242:left-by-a-crash')
    lock = left.lock
    const staleAt = new Date(Date.now() - PLACEMENT_LOCK_STALE_MS - 1_000)
    await utimes(lock, staleAt, staleAt)

    await run(left.store.create('host-secret-key', encode('key')))

    expect(thirdTookLock).toEqual([false])
    expect(await readdir(left.store.directory)).toEqual([KEY_FILE])
  })
})
