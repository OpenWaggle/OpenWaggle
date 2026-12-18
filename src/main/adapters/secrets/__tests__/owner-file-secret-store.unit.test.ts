import { chmod, mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PlatformServicesLive } from '../../../platform/platform-services'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Option from 'effect/Option'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fileSystemFailure,
  installFileSystemOverrides,
  restoreNodePlatformServices,
} from '../../../test-support/platform-file-system'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeOwnerFileSecretStore, SECRETS_DIRECTORY_NAME } from '../owner-file-secret-store'

const OWNER_ONLY_FILE = 0o600
const OWNER_ONLY_FOLDER = 0o700
const PERMISSION_BITS = 0o777
const encode = (text: string) => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

async function storeIn(stateRoot: string) {
  return Effect.runPromise(
    makeOwnerFileSecretStore(stateRoot).pipe(Effect.provide(PlatformServicesLive)),
  )
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const platform = vi.hoisted(() => {
  const state: { name: NodeJS.Platform } = { name: process.platform }
  return state
})

vi.mock(import('../../platform/platform-info'), async (importOriginal) => ({
  ...(await importOriginal()),
  osPlatform: () => platform.name,
}))

afterEach(() => {
  restoreNodePlatformServices()
  platform.name = process.platform
})

/** A secret another process or a copy left readable by others, in a folder open to them. */
async function secretOpenToOthers(stateRoot: string) {
  const folder = path.join(stateRoot, SECRETS_DIRECTORY_NAME)
  await mkdir(folder, { mode: 0o755 })
  await chmod(folder, 0o755)
  const file = path.join(folder, 'host-secret-key.bin')
  await writeFile(file, 'key', { mode: 0o644 })
  await chmod(file, 0o644)
  return { folder, file }
}

describe('the Host secret store (ADR 0090)', () => {
  it('keeps each secret in an owner-only file in an owner-only folder', async () => {
    const stateRoot = await temporaryTestDirectory('secret-store-')
    const store = await storeIn(stateRoot)

    await run(store.set('web-search-key.brave', encode('first')))
    await run(store.set('web-search-key.brave', encode('second')))

    const folder = path.join(stateRoot, SECRETS_DIRECTORY_NAME)
    expect((await stat(folder)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FOLDER)
    expect((await stat(path.join(folder, 'web-search-key.brave.bin'))).mode & PERMISSION_BITS).toBe(
      OWNER_ONLY_FILE,
    )
    // The temporary file a write goes through is renamed into place.
    expect(await readdir(folder)).toEqual(['web-search-key.brave.bin'])
    const read = await run(store.get('web-search-key.brave'))
    expect(Option.map(read, decode)).toEqual(Option.some('second'))
  })

  it('secures a folder another process left open to others', async () => {
    const stateRoot = await temporaryTestDirectory('secret-store-')
    const store = await storeIn(stateRoot)
    await run(store.set('a', encode('1')))
    await chmod(path.join(stateRoot, SECRETS_DIRECTORY_NAME), 0o755)

    await run(store.set('b', encode('2')))

    expect((await stat(path.join(stateRoot, SECRETS_DIRECTORY_NAME))).mode & PERMISSION_BITS).toBe(
      OWNER_ONLY_FOLDER,
    )
  })

  it('makes an existing folder and secret left open to others owner-only before reading', async () => {
    platform.name = 'linux'
    const stateRoot = await temporaryTestDirectory('secret-store-')
    const { folder, file } = await secretOpenToOthers(stateRoot)
    const store = await storeIn(stateRoot)

    expect(Option.map(await run(store.get('host-secret-key')), decode)).toEqual(Option.some('key'))

    expect((await stat(folder)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FOLDER)
    expect((await stat(file)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FILE)
  })

  it('changes no mode on Windows, which has none to tighten', async () => {
    platform.name = 'win32'
    const changed: string[] = []
    installFileSystemOverrides({
      chmod: (target) => Effect.sync(() => void changed.push(target)),
    })
    const stateRoot = await temporaryTestDirectory('secret-store-')
    await secretOpenToOthers(stateRoot)
    const store = await storeIn(stateRoot)

    await run(store.get('host-secret-key'))
    await run(store.set('web-search-key.brave', encode('value')))

    expect(changed.filter((target) => !target.endsWith('.tmp'))).toEqual([])
  })

  it.each(['', '../escape', 'nested/name', 'back\\slash', 'nul\0name'])(
    'refuses the name %j, which could leave the folder',
    async (name) => {
      const store = await storeIn(await temporaryTestDirectory('secret-store-'))
      for (const write of [store.set, store.create]) {
        const failure = await run(write(name, encode('planted')).pipe(Effect.flip))
        expect(failure._tag).toBe('SecretStoreNameError')
      }
      expect((await run(store.get(name).pipe(Effect.flip)))._tag).toBe('SecretStoreNameError')
    },
  )

  it('creates a secret once and never replaces one that exists', async () => {
    const store = await storeIn(await temporaryTestDirectory('secret-store-'))

    await run(store.create('profile-credential.abc', encode('kept')))
    const second = await run(
      store.create('profile-credential.abc', encode('other')).pipe(Effect.flip),
    )

    expect(second._tag).toBe('SecretAlreadyExistsError')
    expect(Option.map(await run(store.get('profile-credential.abc')), decode)).toEqual(
      Option.some('kept'),
    )
    expect(await readdir(store.directory)).toEqual(['profile-credential.abc.bin'])
  })

  it.each([
    ['PermissionDenied', 'EPERM'],
    ['Unknown', 'ENOTSUP'],
    ['Unknown', 'EXDEV'],
  ] as const)(
    'creates a secret in place where the file system refuses hard links (%s %s)',
    async (tag, code) => {
      installFileSystemOverrides({
        link: (from) => Effect.fail(fileSystemFailure(tag, 'link', { path: from, code })),
      })
      const store = await storeIn(await temporaryTestDirectory('secret-store-'))

      await run(store.create('host-secret-key', encode('kept')))
      const second = await run(store.create('host-secret-key', encode('other')).pipe(Effect.flip))

      expect(second._tag).toBe('SecretAlreadyExistsError')
      expect(Option.map(await run(store.get('host-secret-key')), decode)).toEqual(
        Option.some('kept'),
      )
      expect(await readdir(store.directory)).toEqual(['host-secret-key.bin'])
      expect(
        (await stat(path.join(store.directory, 'host-secret-key.bin'))).mode & PERMISSION_BITS,
      ).toBe(OWNER_ONLY_FILE)
    },
  )

  it('fails a create whose link fails for another reason', async () => {
    installFileSystemOverrides({
      link: (from) =>
        Effect.fail(fileSystemFailure('Unknown', 'link', { path: from, code: 'EIO' })),
    })
    const store = await storeIn(await temporaryTestDirectory('secret-store-'))

    const failure = await run(store.create('host-secret-key', encode('key')).pipe(Effect.flip))

    expect(failure._tag).toBe('SecretStoreError')
    expect(await readdir(store.directory)).toEqual([])
  })

  it('lists by prefix without values and removes idempotently', async () => {
    const store = await storeIn(await temporaryTestDirectory('secret-store-'))
    await run(store.set('mcp-secret.b', encode('b')))
    await run(store.set('mcp-secret.a', encode('a')))
    await run(store.set('web-search-key.brave', encode('k')))

    const listed = await run(store.list('mcp-secret.'))
    expect(listed.map((secret) => secret.name)).toEqual(['mcp-secret.a', 'mcp-secret.b'])
    expect(listed.every((secret) => secret.updatedAt > 0)).toBe(true)

    await run(store.remove('mcp-secret.a'))
    await run(store.remove('mcp-secret.a'))
    expect((await run(store.list('mcp-secret.'))).map((secret) => secret.name)).toEqual([
      'mcp-secret.b',
    ])
    expect(await run(store.get('mcp-secret.a'))).toEqual(Option.none())
  })

  it('removes its temporary file when a write is interrupted before it is placed', async () => {
    const stateRoot = await temporaryTestDirectory('secret-store-')
    let renameStarted: () => void = () => undefined
    const renaming = new Promise<void>((resolve) => {
      renameStarted = resolve
    })
    installFileSystemOverrides({
      rename: () => Effect.sync(() => renameStarted()).pipe(Effect.andThen(Effect.never)),
    })
    const store = await storeIn(stateRoot)

    const write = Effect.runFork(store.set('web-search-key.brave', encode('value')))
    await renaming
    await Effect.runPromise(Fiber.interrupt(write))

    expect(await readdir(path.join(stateRoot, SECRETS_DIRECTORY_NAME))).toEqual([])
  })

  it('lists nothing before anything was saved', async () => {
    const store = await storeIn(await temporaryTestDirectory('secret-store-'))
    expect(await run(store.list(''))).toEqual([])
  })
})
