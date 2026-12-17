import path from 'node:path'
import type { HostSecretImportItem } from '@shared/schemas/host-secret-import'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { PlatformServicesLive } from '../../../platform/platform-services'
import { readStoredProfileCredential } from '../../../session-host/profile-credential-storage'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createEncryptedMcpSecretVault } from '../../mcp/encrypted-mcp-secret-vault-service'
import { importHostSecrets } from '../host-secret-import'
import {
  CREDENTIAL,
  fakeKeychain,
  hostStores,
  IDENTITY,
  keychainSealedProfile,
  move,
  moveRecord,
  PROFILE,
  snapshot,
} from './keychain-secret-move-profile'

describe('moving the keychain-sealed Host secrets (ADR 0090)', () => {
  it('moves every secret into the Host’s own sealing and leaves the originals as they were', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const before = await snapshot(profile.userData)

    const outcome = await move(profile, (items) => importHostSecrets(items, host.targets))

    expect(outcome.unopened).toEqual([])
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-1', exa: 'exa-1' })
    await expect(host.vault.resolve('TOKEN')).resolves.toBe('token-1')
    await expect(host.signIns()).resolves.toBe(
      JSON.stringify({ 'server-a': { tokens: { access_token: 'a' } } }),
    )
    await expect(
      readStoredProfileCredential({ stateRoot: host.stateRoot, profileName: PROFILE }),
    ).resolves.toBe(CREDENTIAL)
    // A rollback reads the keychain-sealed files, unchanged, with the keychain.
    expect(await snapshot(profile.userData)).toEqual(before)
    const rolledBack = createEncryptedMcpSecretVault(
      path.join(profile.userData, 'web-search-keys.json'),
      profile.keychain,
    )
    await expect(rolledBack.resolve('brave')).resolves.toBe('brave-1')
    await expect(
      createEncryptedMcpSecretVault(path.join(profile.mcp, 'vault.json'), profile.keychain).resolve(
        'TOKEN',
      ),
    ).resolves.toBe('token-1')
  })

  it('moves nothing again once every file is recorded, and keeps what the Host saved since', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const sent: HostSecretImportItem[][] = []
    const send = async (items: readonly HostSecretImportItem[]) => {
      sent.push([...items])
      return importHostSecrets(items, host.targets)
    }
    await move(profile, send)
    await host.webSearch.save({ service: 'brave', key: 'brave-2' })

    await move(profile, send)
    const again = await importHostSecrets(sent.flat(), host.targets)

    expect(sent).toHaveLength(4)
    expect(again.every((result) => result.outcome === 'kept')).toBe(true)
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-2', exa: 'exa-1' })
  })

  it('continues an interrupted move on the next start without losing a secret', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    let calls = 0
    const interrupted = async (items: readonly HostSecretImportItem[]) => {
      calls += 1
      // The second file reaches the Host, which saves it, but the answer never comes back.
      if (calls === 2) {
        await importHostSecrets(items, host.targets)
        throw new Error('The Session Host connection closed.')
      }
      return importHostSecrets(items, host.targets)
    }

    await expect(move(profile, interrupted)).rejects.toThrow(/connection closed/u)
    expect(Object.keys((await moveRecord(profile)).moved)).toHaveLength(1)

    const resumed = vi.fn((items: readonly HostSecretImportItem[]) =>
      importHostSecrets(items, host.targets),
    )
    await move(profile, resumed)

    expect(resumed).toHaveBeenCalledTimes(3)
    await expect(host.vault.resolve('TOKEN')).resolves.toBe('token-1')
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-1', exa: 'exa-1' })
    await expect(
      readStoredProfileCredential({ stateRoot: host.stateRoot, profileName: PROFILE }),
    ).resolves.toBe(CREDENTIAL)
  })

  it('moves what the keychain opens and names what it refuses, to be entered again', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const refusingExa = fakeKeychain({
      decryptStringAsync: async (value) => {
        const opened = await profile.keychain.decryptStringAsync(value)
        if (opened.result === 'exa-1') throw new Error('Sealed for another account.')
        return opened
      },
    })

    const outcome = await move(
      profile,
      (items) => importHostSecrets(items, host.targets),
      refusingExa,
    )

    expect(outcome.unopened).toEqual(['exa'])
    await expect(host.webSearch.keys()).resolves.toEqual({ brave: 'brave-1' })
    await expect(host.vault.resolve('TOKEN')).resolves.toBe('token-1')
  })

  it('moves a file again after a rollback wrote to it', async () => {
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const host = hostStores(profile)
    const send = (items: readonly HostSecretImportItem[]) => importHostSecrets(items, host.targets)
    await move(profile, send)

    // The older version, run again, saves a key in its own file.
    await createEncryptedMcpSecretVault(
      path.join(profile.userData, 'web-search-keys.json'),
      profile.keychain,
    ).set('tavily', 'tavily-1')
    await move(profile, send)

    await expect(host.webSearch.keys()).resolves.toEqual({
      brave: 'brave-1',
      exa: 'exa-1',
      tavily: 'tavily-1',
    })
  })
})

describe('the secrets a Host waits for (ADR 0090)', () => {
  it('names, without the keychain, what the desktop app has not moved yet', async () => {
    const { keychainSecretsAwaitingMove } = await import('../keychain-secrets-awaiting-move')
    const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-move-'))
    const locations = { userData: profile.userData, sharedMcpDirectory: profile.shared }
    const awaiting = () =>
      Effect.runPromise(
        keychainSecretsAwaitingMove(locations).pipe(Effect.provide(PlatformServicesLive)),
      )

    await expect(awaiting()).resolves.toEqual([
      'web-search-keys:brave',
      'web-search-keys:exa',
      'mcp-vault:TOKEN',
      'mcp-oauth-states:MCP sign-ins',
      `profile-credential:${IDENTITY}`,
    ])
    const host = hostStores(profile)
    await move(profile, (items) => importHostSecrets(items, host.targets))
    await expect(awaiting()).resolves.toEqual([])
  })
})
