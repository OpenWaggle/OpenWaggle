/**
 * A desktop profile whose Host secrets an older version sealed with a fake keychain, the Host's
 * stores in it sealed with its own key, and the move between them, for the keychain move tests.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PlatformServicesLive } from '../../../platform/platform-services'
import type {
  HostSecretImportItem,
  HostSecretImportResult,
} from '@shared/schemas/host-secret-import'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import type { SecureStorageShape } from '../../../ports/desktop-shell/secure-storage'
import { importMcpOAuthLayer } from '../../mcp/credentials/mcp-oauth-layer-import'
import { createMcpOAuthStateBackend } from '../../mcp/credentials/mcp-oauth-state-backend'
import { createEncryptedMcpSecretVault } from '../../mcp/encrypted-mcp-secret-vault-service'
import { createWebSearchKeyStore } from '../../web-search/web-search-key-store'
import { type HostSecretImportTargets, importProfileCredentialFile } from '../host-secret-import'
import {
  itemSealing,
  MCP_OAUTH_SEALED_ITEM,
  makeHostSecretSealing,
  storeSealing,
} from '../host-secret-sealing'
import { moveKeychainSecrets } from '../keychain-secret-move'
import { readKeychainSecretMoveRecord } from '../keychain-secret-sources'

export const CREDENTIAL = 'c'.repeat(43)
export const PROFILE = 'phone'
export const IDENTITY = createHash('sha256').update(PROFILE).digest('hex')

/** The keychain as the desktop app reads it: what another account sealed it refuses. */
export function fakeKeychain(overrides: Partial<SecureStorageShape> = {}) {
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

export async function keychainSealedProfile(root: string) {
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
export function hostStores(profile: KeychainSealedProfile) {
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
  const targets: HostSecretImportTargets = {
    webSearchKey: (service, value, since) => webSearch.importKey(service, value, since),
    mcpSecret: (name, value, since) => vault.importSecret(name, value, since),
    mcpOAuthLayer: (layer, since) => importMcpOAuthLayer(oauthOptions, layer, since),
    profileCredential: (identity, value, since) =>
      Effect.runPromise(
        importProfileCredentialFile(stateRoot, identity, value, since).pipe(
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
    /** A sign-in Pi saves through the Host, as a new sign-in or a token refresh does. */
    signIn: (key: string, state: unknown) =>
      oauth.withLockAsync(async (current) => {
        const states: unknown = JSON.parse(current ?? '{}')
        return {
          result: undefined,
          next: JSON.stringify({ ...(isRecord(states) ? states : {}), [key]: state }),
        }
      }),
  }
}

export function move(
  profile: KeychainSealedProfile,
  send: (items: readonly HostSecretImportItem[]) => Promise<readonly HostSecretImportResult[]>,
  keychain: SecureStorageShape = profile.keychain,
) {
  return Effect.runPromise(
    moveKeychainSecrets({
      locations: { userData: profile.userData, sharedMcpDirectory: profile.shared },
      keychain,
      send,
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}

export async function snapshot(userData: string) {
  const files = [
    'web-search-keys.json',
    'mcp/vault.json',
    'mcp/oauth-states.json',
    `session-host/profile-credentials/${IDENTITY}.credential`,
  ]
  return Promise.all(files.map((file) => readFile(path.join(userData, file))))
}

export type KeychainSealedProfile = Awaited<ReturnType<typeof keychainSealedProfile>>

/** The move record of `profile`'s desktop app. */
export function moveRecord(profile: KeychainSealedProfile) {
  return Effect.runPromise(
    readKeychainSecretMoveRecord({
      userData: profile.userData,
      sharedMcpDirectory: profile.shared,
    }).pipe(Effect.provide(PlatformServicesLive)),
  )
}
