import { createCipheriv, randomBytes } from 'node:crypto'
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { type HostSealedItem, makeHostSecretSealing } from '../host-secret-sealing'
import { SECRETS_DIRECTORY_NAME } from '../owner-file-secret-store'

const PERMISSION_BITS = 0o777
const OWNER_ONLY_FILE = 0o600
const IV_BYTES = 12
const TAG_BYTES = 16
const PREFIX = Buffer.from('owhs1:')
const BRAVE: HostSealedItem = { store: 'web-search-keys', name: 'brave' }

describe('the Host secret sealing (ADR 0090)', () => {
  it('seals with a key in an owner-only file, and opens what it sealed', async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const sealing = makeHostSecretSealing(stateRoot)

    await expect(sealing.isAsyncEncryptionAvailable()).resolves.toBe(true)
    const sealed = await sealing.seal(BRAVE, 'brave-secret')

    expect(sealed.toString('utf8')).not.toContain('brave-secret')
    await expect(sealing.open(BRAVE, sealed)).resolves.toBe('brave-secret')
    const key = path.join(stateRoot, SECRETS_DIRECTORY_NAME, 'host-secret-key.bin')
    expect((await stat(key)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FILE)
  })

  it('opens in another process what this one sealed, with the same key', async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const [first, second] = [makeHostSecretSealing(stateRoot), makeHostSecretSealing(stateRoot)]

    const sealed = await Promise.all([first.seal(BRAVE, 'one'), second.seal(BRAVE, 'two')])

    await expect(second.open(BRAVE, sealed[0])).resolves.toBe('one')
    await expect(first.open(BRAVE, sealed[1])).resolves.toBe('two')
    expect(await readdir(path.join(stateRoot, SECRETS_DIRECTORY_NAME))).toEqual([
      'host-secret-key.bin',
    ])
  })

  it('refuses a value the keychain sealed, and one changed since', async () => {
    const sealing = makeHostSecretSealing(await temporaryTestDirectory('host-sealing-'))
    const sealed = await sealing.seal(BRAVE, 'value')
    const changed = Buffer.from(sealed)
    changed[changed.byteLength - 1] = (changed.at(-1) ?? 0) ^ 1

    await expect(sealing.open(BRAVE, Buffer.from('v10keychain'))).rejects.toMatchObject({
      _tag: 'HostSealedValueError',
      reason: 'not-host-sealed',
    })
    await expect(sealing.open(BRAVE, changed)).rejects.toMatchObject({
      reason: 'does-not-open',
    })
  })

  it('refuses a value moved to another store or name', async () => {
    const sealing = makeHostSecretSealing(await temporaryTestDirectory('host-sealing-'))
    const sealed = await sealing.seal({ store: 'mcp-vault', name: 'github' }, 'token')

    await expect(sealing.open({ store: 'mcp-vault', name: 'github' }, sealed)).resolves.toBe(
      'token',
    )
    for (const moved of [
      { store: 'mcp-vault', name: 'gitlab' },
      { store: 'web-search-keys', name: 'github' },
      { store: 'profile-credential', name: 'github' },
    ] satisfies HostSealedItem[]) {
      await expect(sealing.open(moved, sealed)).rejects.toMatchObject({ reason: 'does-not-open' })
    }
  })

  it('refuses a value cut short of its whole tag', async () => {
    const sealing = makeHostSecretSealing(await temporaryTestDirectory('host-sealing-'))
    // An empty value seals to its iv and tag alone; GCM verifies a tag cut to 4 bytes unless told
    // to expect 16.
    const sealed = await sealing.seal(BRAVE, '')
    const shortBody = PREFIX.byteLength + IV_BYTES + TAG_BYTES / 4

    await expect(sealing.open(BRAVE, sealed)).resolves.toBe('')
    await expect(sealing.open(BRAVE, sealed.subarray(0, shortBody))).rejects.toMatchObject({
      reason: 'does-not-open',
    })
    await expect(sealing.open(BRAVE, PREFIX)).rejects.toMatchObject({ reason: 'does-not-open' })
  })

  it('is unavailable while its state root cannot hold the key, and recovers once it can', async () => {
    const parent = await temporaryTestDirectory('host-sealing-')
    const stateRoot = path.join(parent, 'state')
    await writeFile(stateRoot, 'a file where the folder goes')
    const sealing = makeHostSecretSealing(stateRoot)

    await expect(sealing.isAsyncEncryptionAvailable()).resolves.toBe(false)
    await rm(stateRoot)
    await expect(sealing.isAsyncEncryptionAvailable()).resolves.toBe(true)
  })

  it("opens the sealed format as Node's cipher writes it, binding the item's store and name", async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const sealing = makeHostSecretSealing(stateRoot)
    await sealing.isAsyncEncryptionAvailable()
    const key = await readFile(path.join(stateRoot, SECRETS_DIRECTORY_NAME, 'host-secret-key.bin'))
    // The sealed format, written straight through Node's cipher.
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(JSON.stringify(['web-search-keys', 'brave'])))
    const body = Buffer.concat([cipher.update('saved earlier', 'utf8'), cipher.final()])
    const earlier = Buffer.concat([PREFIX, iv, cipher.getAuthTag(), body])

    await expect(sealing.open(BRAVE, earlier)).resolves.toBe('saved earlier')
  })
})
