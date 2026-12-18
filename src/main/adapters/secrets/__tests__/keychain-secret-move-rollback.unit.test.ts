/**
 * A keychain-sealed file a rolled-back version wrote to after the move is moved again (ADR 0090):
 * each value it changed replaces the Host's, but only where the Host has not written that entry
 * since the move. Replacing every value of the file lost a key the Host rotated after the move,
 * and brought an older MCP sign-in back over a newer one (#640 review).
 */
import { rename, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { HostSecretImportItem } from '@shared/schemas/host-secret-import'
import { describe, expect, it } from 'vitest'
import { readStoredProfileCredential } from '../../../session-host/profile-credential-storage'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createEncryptedMcpSecretVault } from '../../mcp/encrypted-mcp-secret-vault-service'
import { importHostSecrets } from '../host-secret-import'
import { hostSecretSealing } from '../host-secret-sealing'
import {
  hostStores,
  IDENTITY,
  type KeychainSealedProfile,
  keychainSealedProfile,
  move,
  PROFILE,
} from './keychain-secret-move-profile'

/** Lets the clock move on, so a write after the move is later than the move's recorded time. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

/** A profile whose keychain-sealed files the desktop app moved into the Host once. */
async function movedProfile(
  prepare: (profile: KeychainSealedProfile) => Promise<void> = async () => {},
) {
  const profile = await keychainSealedProfile(await temporaryTestDirectory('keychain-rollback-'))
  await prepare(profile)
  const host = hostStores(profile)
  const sent: HostSecretImportItem[] = []
  const send = (items: readonly HostSecretImportItem[]) => {
    sent.push(...items)
    return importHostSecrets(items, host.targets)
  }
  await move(profile, send)
  await tick()
  return { profile, host, sent, moveAgain: () => move(profile, send) }
}

/** The older version's own vault in `profile` (`web-search-keys.json`, `mcp/vault.json`). */
function olderVault(profile: KeychainSealedProfile, file: 'web-search' | 'mcp') {
  return createEncryptedMcpSecretVault(
    file === 'web-search'
      ? path.join(profile.userData, 'web-search-keys.json')
      : path.join(profile.mcp, 'vault.json'),
    profile.keychain,
  )
}

/** Writes the older version's sign-in store, as it saves one: a new file renamed into place. */
async function olderSignIns(
  profile: KeychainSealedProfile,
  states: Readonly<Record<string, { readonly tokens: { readonly access_token: string } }>>,
) {
  const sealed = await profile.keychain.encryptStringAsync(
    JSON.stringify({ states, tombstones: {} }),
  )
  const file = path.join(profile.mcp, 'oauth-states.json')
  await writeFile(
    `${file}.new`,
    JSON.stringify({ version: 1, encrypted: sealed.toString('base64') }),
  )
  await rename(`${file}.new`, file)
}

describe('moving a file a rolled-back version wrote to again (ADR 0090)', () => {
  it('replaces the web search key the rollback rotated and keeps the one the Host rotated', async () => {
    const { profile, host, moveAgain } = await movedProfile()
    await host.webSearch.save({ service: 'exa', key: 'exa-host' })
    await tick()

    await olderVault(profile, 'web-search').set('brave', 'brave-rotated')
    await moveAgain()

    await expect(host.webSearch.keys()).resolves.toEqual({
      brave: 'brave-rotated',
      exa: 'exa-host',
    })
  })

  it('replaces the MCP secret the rollback rotated and keeps the one the Host rotated', async () => {
    const { profile, host, sent, moveAgain } = await movedProfile((older) =>
      olderVault(older, 'mcp')
        .set('OTHER', 'other-1')
        .then(() => undefined),
    )
    await host.vault.set('OTHER', 'other-host')
    await tick()

    await olderVault(profile, 'mcp').set('TOKEN', 'token-rotated')
    sent.length = 0
    await moveAgain()

    // Only the entry saved after the move is sent again.
    expect(sent.map((item) => item.name)).toEqual(['TOKEN'])
    await expect(host.vault.resolve('TOKEN')).resolves.toBe('token-rotated')
    await expect(host.vault.resolve('OTHER')).resolves.toBe('other-host')
  })

  it('keeps an MCP sign-in the Host made after the move over the older one in the file', async () => {
    const serverC = { tokens: { access_token: 'c' } }
    const { profile, host, moveAgain } = await movedProfile((older) =>
      olderSignIns(older, { 'server-a': { tokens: { access_token: 'a' } }, 'server-c': serverC }),
    )
    const serverCNewer = { tokens: { access_token: 'c-refreshed' } }
    await host.signIn('server-c', serverCNewer)
    await tick()

    // The older version signs in to server-a again; its file still holds the older server-c.
    const serverANewer = { tokens: { access_token: 'a-2' } }
    await olderSignIns(profile, { 'server-a': serverANewer, 'server-c': serverC })
    await moveAgain()

    expect(JSON.parse((await host.signIns()) ?? '{}')).toEqual({
      'server-a': serverANewer,
      'server-c': serverCNewer,
    })
  })

  it('keeps a profile credential the Host rotated after the move', async () => {
    const { profile, host, moveAgain } = await movedProfile()
    const stored = path.join(host.stateRoot, 'profile-credentials', `${IDENTITY}.host-credential`)
    const rotated = 'e'.repeat(43)
    await writeFile(
      stored,
      await hostSecretSealing(host.stateRoot).seal(
        { store: 'profile-credential', name: IDENTITY },
        rotated,
      ),
    )
    const later = new Date(Date.now() + 1_000)
    await utimes(stored, later, later)

    const credential = path.join(
      profile.userData,
      'session-host',
      'profile-credentials',
      `${IDENTITY}.credential`,
    )
    await writeFile(`${credential}.new`, await profile.keychain.encryptStringAsync('d'.repeat(43)))
    await rename(`${credential}.new`, credential)
    const outcome = await moveAgain()

    expect(outcome.moved).toEqual([credential])
    await expect(
      readStoredProfileCredential({ stateRoot: host.stateRoot, profileName: PROFILE }),
    ).resolves.toBe(rotated)
  })
})
