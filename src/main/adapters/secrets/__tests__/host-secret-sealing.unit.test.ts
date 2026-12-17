import { createCipheriv, randomBytes } from 'node:crypto'
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { makeHostSecretSealing } from '../host-secret-sealing'
import { SECRETS_DIRECTORY_NAME } from '../owner-file-secret-store'

const PERMISSION_BITS = 0o777
const OWNER_ONLY_FILE = 0o600
const IV_BYTES = 12

describe('the Host secret sealing (ADR 0084)', () => {
  it('seals with a key in an owner-only file, and opens what it sealed', async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const sealing = makeHostSecretSealing(stateRoot)

    await expect(sealing.isAsyncEncryptionAvailable()).resolves.toBe(true)
    const sealed = await sealing.encryptStringAsync('brave-secret')

    expect(sealed.toString('utf8')).not.toContain('brave-secret')
    await expect(sealing.decryptStringAsync(sealed)).resolves.toEqual({ result: 'brave-secret' })
    const key = path.join(stateRoot, SECRETS_DIRECTORY_NAME, 'host-secret-key.bin')
    expect((await stat(key)).mode & PERMISSION_BITS).toBe(OWNER_ONLY_FILE)
  })

  it('opens in another process what this one sealed, with the same key', async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const [first, second] = [makeHostSecretSealing(stateRoot), makeHostSecretSealing(stateRoot)]

    const sealed = await Promise.all([
      first.encryptStringAsync('one'),
      second.encryptStringAsync('two'),
    ])

    await expect(second.decryptStringAsync(sealed[0])).resolves.toEqual({ result: 'one' })
    await expect(first.decryptStringAsync(sealed[1])).resolves.toEqual({ result: 'two' })
    expect(await readdir(path.join(stateRoot, SECRETS_DIRECTORY_NAME))).toEqual([
      'host-secret-key.bin',
    ])
  })

  it('refuses a value the keychain sealed, and one changed since', async () => {
    const sealing = makeHostSecretSealing(await temporaryTestDirectory('host-sealing-'))
    const sealed = await sealing.encryptStringAsync('value')
    const changed = Buffer.from(sealed)
    changed[changed.byteLength - 1] = (changed.at(-1) ?? 0) ^ 1

    await expect(sealing.decryptStringAsync(Buffer.from('v10keychain'))).rejects.toMatchObject({
      _tag: 'HostSealedValueError',
      reason: 'not-host-sealed',
    })
    await expect(sealing.decryptStringAsync(changed)).rejects.toMatchObject({
      reason: 'does-not-open',
    })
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

  it("opens the sealed format as Node's cipher writes it, with no additional data bound", async () => {
    const stateRoot = await temporaryTestDirectory('host-sealing-')
    const sealing = makeHostSecretSealing(stateRoot)
    await sealing.isAsyncEncryptionAvailable()
    const key = await readFile(path.join(stateRoot, SECRETS_DIRECTORY_NAME, 'host-secret-key.bin'))
    // The sealed format, written straight through Node's cipher with no additional data.
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const body = Buffer.concat([cipher.update('saved earlier', 'utf8'), cipher.final()])
    const earlier = Buffer.concat([Buffer.from('owhs1:'), iv, cipher.getAuthTag(), body])

    await expect(sealing.decryptStringAsync(earlier)).resolves.toEqual({ result: 'saved earlier' })
  })
})
