import type { HostSecretImportItem } from '@shared/schemas/host-secret-import'
import { describe, expect, it, vi } from 'vitest'
import { McpVaultError } from '../../../ports/mcp-errors'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importHostSecrets } from '../host-secret-import'
import {
  fakeKeychain,
  hostStores,
  keychainSealedProfile,
  move,
  moveRecord,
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
})
