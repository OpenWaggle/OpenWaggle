import { rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { HostSecretImportItem } from '@shared/schemas/host-secret-import'
import { describe, expect, it, vi } from 'vitest'
import { McpVaultError } from '../../../ports/mcp-errors'
import { readStoredProfileCredential } from '../../../session-host/profile-credential-storage'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createEncryptedMcpSecretVault } from '../../mcp/encrypted-mcp-secret-vault-service'
import { importHostSecrets } from '../host-secret-import'
import {
  fakeKeychain,
  hostStores,
  IDENTITY,
  keychainSealedProfile,
  move,
  moveRecord,
  PROFILE,
} from './keychain-secret-move-profile'

/** When the move records a keychain-sealed file as moved, and what it records (ADR 0090). */
describe('recording the keychain move (ADR 0090)', () => {
  it('records a file only once the Host confirmed every secret it was sent', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    // An older Host, or one that stopped part way, answers for fewer secrets than it was sent.
    const partial = async (items: readonly HostSecretImportItem[]) =>
      (await importHostSecrets(items, host.targets)).slice(1)

    await expect(move(profile, partial)).rejects.toThrow(/did not confirm web-search-key brave\./u)
    expect((await moveRecord(profile)).moved).toEqual({})
  })

  it('records nothing while the keychain does not answer, and moves once it does', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const stalled = fakeKeychain({
      decryptStringAsync: async () => {
        throw new McpVaultError({ reason: 'encryption-unavailable', message: 'No answer.' })
      },
    })
    const send = vi.fn((items: readonly HostSecretImportItem[]) =>
      importHostSecrets(items, host.targets),
    )

    await expect(move(profile, send, stalled)).rejects.toThrow(/did not answer/u)
    expect(send).not.toHaveBeenCalled()

    await move(profile, send)
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-1', exa: 'exa-1' })
  })

  it('records nothing as unopened when the keychain is denied, and moves once it is allowed', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    // A Deny at the keychain's prompt: it refuses every value, a new one too.
    const deny = async () => {
      throw new Error('The user denied access to the keychain.')
    }
    const denied = fakeKeychain({ encryptStringAsync: deny, decryptStringAsync: deny })
    const send = vi.fn((items: readonly HostSecretImportItem[]) =>
      importHostSecrets(items, host.targets),
    )

    await expect(move(profile, send, denied)).rejects.toThrow(/not allowed/u)
    expect(send).not.toHaveBeenCalled()
    expect((await moveRecord(profile)).moved).toEqual({})

    const outcome = await move(profile, send)
    expect(outcome.unopened).toEqual([])
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-1', exa: 'exa-1' })
  })

  it('keeps the value the Host has on a first move', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    // Saved through a Host the CLI started before the desktop app moved anything.
    await host.webSearch.save({ service: 'brave', key: 'brave-host' })
    const sent: HostSecretImportItem[] = []

    await move(profile, (items) => {
      sent.push(...items)
      return importHostSecrets(items, host.targets)
    })

    expect(sent.some((item) => item.replaceUnchangedSince !== undefined)).toBe(false)
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-host', exa: 'exa-1' })
  })

  it('lets a newer value a rolled-back version saved after the move replace the Host’s', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const send = (items: readonly HostSecretImportItem[]) => importHostSecrets(items, host.targets)
    await move(profile, send)
    const serverB = { tokens: { access_token: 'b' } }
    await host.targets.mcpOAuthLayer({ states: { 'server-b': serverB }, tombstones: {} })

    // The older version, run again, rotates a web search key, an MCP secret, a sign-in and the
    // credential.
    await createEncryptedMcpSecretVault(
      path.join(profile.userData, 'web-search-keys.json'),
      profile.keychain,
    ).set('brave', 'brave-rotated')
    await createEncryptedMcpSecretVault(path.join(profile.mcp, 'vault.json'), profile.keychain).set(
      'TOKEN',
      'token-rotated',
    )
    const credential = path.join(
      profile.userData,
      'session-host',
      'profile-credentials',
      `${IDENTITY}.credential`,
    )
    await writeFile(`${credential}.new`, await profile.keychain.encryptStringAsync('d'.repeat(43)))
    await rename(`${credential}.new`, credential)
    const rotatedLayer = { states: { 'server-a': { tokens: { access_token: 'a-2' } } } }
    const sealedLayer = await profile.keychain.encryptStringAsync(
      JSON.stringify({ ...rotatedLayer, tombstones: {} }),
    )
    const signIns = path.join(profile.mcp, 'oauth-states.json')
    await writeFile(
      `${signIns}.new`,
      JSON.stringify({ version: 1, encrypted: sealedLayer.toString('base64') }),
    )
    await rename(`${signIns}.new`, signIns)
    const outcome = await move(profile, send)

    expect(outcome.moved).toHaveLength(4)
    // The sign-in the rolled-back version rotated is replaced; the Host's own other one stays.
    expect(JSON.parse((await host.signIns()) ?? '{}')).toEqual({
      ...rotatedLayer.states,
      'server-b': serverB,
    })
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-rotated', exa: 'exa-1' })
    await expect(host.vault.resolve('TOKEN')).resolves.toBe('token-rotated')
    await expect(
      readStoredProfileCredential({ stateRoot: host.stateRoot, profileName: PROFILE }),
    ).resolves.toBe('d'.repeat(43))
  })
})
