/**
 * Creating a secret where the file system has no hard links (ADR 0090): the final name only ever
 * holds a whole file and is never replaced. A crash while the fallback wrote the final name in
 * place left a short Host key, which loses every secret it sealed (#640 review).
 */
import { mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import { afterEach, describe, expect, it } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import {
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeOwnerFileSecretStore, SECRETS_DIRECTORY_NAME } from '../owner-file-secret-store'
import { PLACEMENT_LOCK_STALE_MS } from '../secret-file-placement'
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
})
