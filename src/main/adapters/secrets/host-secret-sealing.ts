import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import { appPaths } from '../../host-shell/app-paths'
import { runPlatformEffect } from '../../platform/platform-services'
import type { SecureStorageShape } from '../../ports/desktop-shell/secure-storage'
import { aes256GcmOpen, aes256GcmSeal } from '../platform/cipher'
import { randomBytes } from '../platform/random'
import { makeOwnerFileSecretStore, type OwnerFileSecretStoreShape } from './owner-file-secret-store'

/** The owner-only secret that seals every other Host secret (ADR 0090). */
export const HOST_SECRET_KEY_NAME = 'host-secret-key'
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
/** Marks a value this sealing wrote; a keychain-sealed value (`v10`, `v11`) never starts with it. */
const SEALED_PREFIX = Buffer.from('owhs1:', 'utf8')

/** The stores whose values the Host seals (ADR 0090). */
export type HostSealedStore =
  | 'web-search-keys'
  | 'mcp-vault'
  | 'mcp-oauth'
  | 'profile-credential'
  | 'source-control-tokens'

/**
 * What a sealed value belongs to: its store and its name there (a web search service, an MCP
 * secret's name, the MCP sign-in store, a profile credential's identity). Sealing binds it as
 * GCM's additional data, so a value copied to another store or name does not open.
 */
export interface HostSealedItem {
  readonly store: HostSealedStore
  readonly name: string
}

/** The single sealed value of the MCP sign-in store, which seals all its sign-ins as one. */
export const MCP_OAUTH_SEALED_ITEM: HostSealedItem = { store: 'mcp-oauth', name: 'oauth-states' }

/** The Host's key, sealing and opening each value for the item it belongs to. */
export interface HostSecretSealingShape {
  readonly isAsyncEncryptionAvailable: () => Promise<boolean>
  readonly seal: (item: HostSealedItem, plainText: string) => Promise<Buffer>
  readonly open: (item: HostSealedItem, sealed: Buffer) => Promise<string>
}

/**
 * A store's sealing for the stores that seal one value per name (web search keys, MCP secrets),
 * in the shape of the keychain's calls with the name beside the value.
 */
export interface HostSealedStoreSealing {
  readonly isAsyncEncryptionAvailable: () => Promise<boolean>
  readonly encryptStringAsync: (plainText: string, name: string) => Promise<Buffer>
  readonly decryptStringAsync: (
    encrypted: Buffer,
    name: string,
  ) => Promise<{ readonly result: string }>
}

/** Bytes the Host's key did not seal, or that were changed since. */
export class HostSealedValueError extends Data.TaggedError('HostSealedValueError')<{
  readonly reason: 'not-host-sealed' | 'does-not-open'
  readonly cause?: unknown
}> {
  override get message() {
    return this.reason === 'not-host-sealed'
      ? 'This value was not sealed by the Session Host; an older version may have saved it in the system keychain.'
      : 'The Session Host could not open this value with its key.'
  }
}

function hostKey(store: OwnerFileSecretStoreShape) {
  const fresh = randomBytes(KEY_BYTES)
  return store.get(HOST_SECRET_KEY_NAME).pipe(
    Effect.flatMap(
      Option.match({
        onSome: Effect.succeed,
        // Two processes may make it at once: the first link wins, and the other reads that key.
        onNone: () =>
          store.create(HOST_SECRET_KEY_NAME, fresh).pipe(
            Effect.as(fresh),
            Effect.catchTag('SecretAlreadyExistsError', () =>
              store.get(HOST_SECRET_KEY_NAME).pipe(Effect.map(Option.getOrElse(() => fresh))),
            ),
          ),
      }),
    ),
    Effect.filterOrFail(
      (key) => key.byteLength === KEY_BYTES,
      () => new HostSealedValueError({ reason: 'does-not-open' }),
    ),
  )
}

/** The additional data an item binds: its store and name, in a form no two items share. */
function additionalDataOf(item: HostSealedItem) {
  return new TextEncoder().encode(JSON.stringify([item.store, item.name]))
}

function seal(key: Uint8Array, item: HostSealedItem, plainText: string) {
  const iv = randomBytes(IV_BYTES)
  const { ciphertext, tag } = aes256GcmSeal({
    key,
    iv,
    plaintext: new TextEncoder().encode(plainText),
    additionalData: additionalDataOf(item),
  })
  return Buffer.concat([SEALED_PREFIX, iv, tag, ciphertext])
}

function open(key: Uint8Array, item: HostSealedItem, value: Buffer) {
  if (!value.subarray(0, SEALED_PREFIX.byteLength).equals(SEALED_PREFIX)) {
    throw new HostSealedValueError({ reason: 'not-host-sealed' })
  }
  const body = value.subarray(SEALED_PREFIX.byteLength)
  // Shorter than its iv and a whole tag: a truncated value, which GCM could otherwise accept.
  if (body.byteLength < IV_BYTES + TAG_BYTES) {
    throw new HostSealedValueError({ reason: 'does-not-open' })
  }
  try {
    const opened = aes256GcmOpen({
      key,
      iv: body.subarray(0, IV_BYTES),
      tag: body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
      ciphertext: body.subarray(IV_BYTES + TAG_BYTES),
      additionalData: additionalDataOf(item),
    })
    return new TextDecoder().decode(opened)
  } catch (cause) {
    throw new HostSealedValueError({ reason: 'does-not-open', cause })
  }
}

/**
 * Seals the Session Host's secrets (web search keys, MCP secrets and sign-ins, profile
 * credentials) with a random key in the owner-only secret store of the Host's state root
 * `stateRoot` (`<userData>/session-host`, ADR 0090), instead
 * of the operating system's keychain, which a Host on plain Node has none of. Each value is bound
 * to its store and name (`HostSealedItem`), so one moved to another store or name does not open;
 * each store keeps its file format and only its sealing changes. The key is read once per process;
 * one that cannot be read or made yet is tried again on the next call.
 */
export function makeHostSecretSealing(stateRoot: string) {
  let key: Promise<Uint8Array> | undefined
  function readKey() {
    key ??= runPlatformEffect(
      makeOwnerFileSecretStore(stateRoot).pipe(Effect.flatMap(hostKey)),
    ).catch((error: unknown) => {
      key = undefined
      throw error
    })
    return key
  }
  const sealing: HostSecretSealingShape = {
    isAsyncEncryptionAvailable: () =>
      readKey().then(
        () => true,
        () => false,
      ),
    seal: async (item, plainText) => seal(await readKey(), item, plainText),
    open: async (item, sealed) => open(await readKey(), item, sealed),
  }
  return sealing
}

const sealings = new Map<string, HostSecretSealingShape>()

/**
 * The sealing of the Host state root `stateRoot`, by default this Host's own
 * (`sessionHostStateRoot`); one per state root. Every sealed store of a profile goes through it, so
 * they share one key, `<userData>/session-host/secrets/host-secret-key.bin`.
 */
export function hostSecretSealing(stateRoot: string = sessionHostStateRoot(appPaths.userData())) {
  let sealing = sealings.get(stateRoot)
  if (!sealing) {
    sealing = makeHostSecretSealing(stateRoot)
    sealings.set(stateRoot, sealing)
  }
  return sealing
}

/** `store`'s sealing in the keychain's shape, each value bound to the name it is saved under. */
export function storeSealing(sealing: HostSecretSealingShape, store: HostSealedStore) {
  const sealed: HostSealedStoreSealing = {
    isAsyncEncryptionAvailable: () => sealing.isAsyncEncryptionAvailable(),
    encryptStringAsync: (plainText, name) => sealing.seal({ store, name }, plainText),
    decryptStringAsync: async (encrypted, name) => ({
      result: await sealing.open({ store, name }, encrypted),
    }),
  }
  return sealed
}

/** The sealing of one item in the keychain's shape, for a store that seals a single value. */
export function itemSealing(sealing: HostSecretSealingShape, item: HostSealedItem) {
  const sealed: SecureStorageShape = {
    isAsyncEncryptionAvailable: () => sealing.isAsyncEncryptionAvailable(),
    encryptStringAsync: (plainText) => sealing.seal(item, plainText),
    decryptStringAsync: async (encrypted) => ({ result: await sealing.open(item, encrypted) }),
  }
  return sealed
}

/** The sealing of this Host's own state root, found at each call. */
const liveSealing: HostSecretSealingShape = {
  isAsyncEncryptionAvailable: () => hostSecretSealing().isAsyncEncryptionAvailable(),
  seal: (item, plainText) => hostSecretSealing().seal(item, plainText),
  open: (item, sealed) => hostSecretSealing().open(item, sealed),
}

/**
 * The sealing of this Host's own state root for each store, found at each call: importing it reads
 * no path, so a module that holds it loads before the Host shell is bound.
 */
export const liveHostSecretSealing = {
  webSearchKeys: storeSealing(liveSealing, 'web-search-keys'),
  mcpVault: storeSealing(liveSealing, 'mcp-vault'),
  mcpOAuth: itemSealing(liveSealing, MCP_OAUTH_SEALED_ITEM),
  sourceControlTokens: storeSealing(liveSealing, 'source-control-tokens'),
}
