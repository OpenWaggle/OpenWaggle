import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PlatformServicesLive } from '../../../platform/platform-services'
import type { HostSecretImportItem } from '@shared/schemas/host-secret-import'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import type { SecureStorageShape } from '../../../ports/desktop-shell/secure-storage'
import { McpVaultError } from '../../../ports/mcp-errors'
import { readStoredProfileCredential } from '../../../session-host/profile-credential-storage'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { importMcpOAuthLayer } from '../../mcp/credentials/mcp-oauth-layer-import'
import { createMcpOAuthStateBackend } from '../../mcp/credentials/mcp-oauth-state-backend'
import { createEncryptedMcpSecretVault } from '../../mcp/encrypted-mcp-secret-vault-service'
import { createWebSearchKeyStore } from '../../web-search/web-search-key-store'
import { importHostSecrets, importProfileCredentialFile } from '../host-secret-import'
import {
  itemSealing,
  MCP_OAUTH_SEALED_ITEM,
  makeHostSecretSealing,
  storeSealing,
} from '../host-secret-sealing'
import { moveKeychainSecrets } from '../keychain-secret-move'
import { readKeychainSecretMoveRecord } from '../keychain-secret-sources'

const CREDENTIAL = 'c'.repeat(43)
const PROFILE = 'phone'
const IDENTITY = createHash('sha256').update(PROFILE).digest('hex')

/** The keychain as the desktop app reads it: what another account sealed it refuses. */
function fakeKeychain(overrides: Partial<SecureStorageShape> = {}) {
  const keychain: SecureStorageShape = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) =>
      Buffer.from(`sealed:${Buffer.from(value).toString('hex')}`),
    decryptStringAsync: async (value) => {
      const text = value.toString()
      if (!text.startsWith('sealed:')) throw new Error('Sealed for another account.')
      return { result: Buffer.from(text.slice('sealed:'.length), 'hex').toString() }
    },
    ...overrides,
  }
  return keychain
}

async function keychainSealedProfile(root: string) {
  const keychain = fakeKeychain()
  const userData = path.join(root, 'user-data')
  const mcp = path.join(userData, 'mcp')
  const credentials = path.join(userData, 'session-host', 'profile-credentials')
  await mkdir(mcp, { recursive: true })
  await mkdir(credentials, { recursive: true })
  const webSearch = createEncryptedMcpSecretVault(
    path.join(userData, 'web-search-keys.json'),
    keychain,
  )
  await webSearch.set('brave', 'brave-1')
  await webSearch.set('exa', 'exa-1')
  await createEncryptedMcpSecretVault(path.join(mcp, 'vault.json'), keychain).set(
    'TOKEN',
    'token-1',
  )
  const layer = { states: { 'server-a': { tokens: { access_token: 'a' } } }, tombstones: {} }
  const sealedLayer = await keychain.encryptStringAsync(JSON.stringify(layer))
  await writeFile(
    path.join(mcp, 'oauth-states.json'),
    JSON.stringify({ version: 1, encrypted: sealedLayer.toString('base64') }),
  )
  await writeFile(
    path.join(credentials, `${IDENTITY}.credential`),
    await keychain.encryptStringAsync(CREDENTIAL),
  )
  return {
    userData,
    mcp,
    shared: path.join(root, 'shared-mcp'),
    keychain,
    piAuth: path.join(root, 'pi.json'),
  }
}

/** The Host's stores in this profile, sealed with its key, as the live import targets build them. */
function hostStores(profile: Awaited<ReturnType<typeof keychainSealedProfile>>) {
  const sealing = makeHostSecretSealing(profile.userData)
  const webSearch = createWebSearchKeyStore(
    path.join(profile.userData, 'web-search-keys.host.json'),
    storeSealing(sealing, 'web-search-keys'),
  )
  const vault = createEncryptedMcpSecretVault(
    path.join(profile.mcp, 'vault.host.json'),
    storeSealing(sealing, 'mcp-vault'),
  )
  const oauthOptions = {
    piAuthPath: profile.piAuth,
    storePath: path.join(profile.mcp, 'oauth-states.host.json'),
    encryption: itemSealing(sealing, MCP_OAUTH_SEALED_ITEM),
  }
  const stateRoot = path.join(profile.userData, 'session-host')
  const targets = {
    webSearchKey: (service: string, value: string) => webSearch.importKey(service, value),
    mcpSecret: async (name: string, value: string) => {
      if (await vault.has(name)) return false
      await vault.set(name, value)
      return true
    },
    mcpOAuthLayer: (layer: Parameters<typeof importMcpOAuthLayer>[1]) =>
      importMcpOAuthLayer(oauthOptions, layer),
    profileCredential: (identity: string, value: string) =>
      Effect.runPromise(
        importProfileCredentialFile(stateRoot, identity, value).pipe(
          Effect.provide(PlatformServicesLive),
        ),
      ),
  }
  const oauth = createMcpOAuthStateBackend(oauthOptions)
  return {
    webSearch,
    vault,
    targets,
    stateRoot,
    signIns: () => oauth.withLockAsync(async (current) => ({ result: current })),
  }
}

function move(
  profile: Awaited<ReturnType<typeof keychainSealedProfile>>,
  send: (items: readonly HostSecretImportItem[]) => Promise<unknown>,
  keychain: SecureStorageShape = profile.keychain,
) {
  return Effect.runPromise(
    moveKeychainSecrets({
      locations: { userData: profile.userData, sharedMcpDirectory: profile.shared },
      keychain,
      send: async (items) => {
        await send(items)
        return []
      },
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

async function snapshot(userData: string) {
  const files = [
    'web-search-keys.json',
    'mcp/vault.json',
    'mcp/oauth-states.json',
    `session-host/profile-credentials/${IDENTITY}.credential`,
  ]
  return Promise.all(files.map((file) => readFile(path.join(userData, file))))
}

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
    const record = await Effect.runPromise(
      readKeychainSecretMoveRecord({
        userData: profile.userData,
        sharedMcpDirectory: profile.shared,
      }).pipe(Effect.provide(PlatformServicesLive)),
    )
    expect(Object.keys(record.moved)).toHaveLength(1)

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
