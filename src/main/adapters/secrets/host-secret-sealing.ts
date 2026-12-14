import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import * as NodeServices from '@effect/platform-node/NodeServices'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { appPaths } from '../../host-shell/app-paths'
import type { SecureStorageShape } from '../../ports/desktop-shell/secure-storage'
import { makeOwnerFileSecretStore, type OwnerFileSecretStoreShape } from './owner-file-secret-store'

/** The owner-only secret that seals every other Host secret (ADR 0084). */
export const HOST_SECRET_KEY_NAME = 'host-secret-key'
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const CIPHER = 'aes-256-gcm'
/** Marks a value this sealing wrote; a keychain-sealed value (`v10`, `v11`) never starts with it. */
const SEALED_PREFIX = Buffer.from('owhs1:', 'utf8')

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
  const fresh = Uint8Array.from(randomBytes(KEY_BYTES))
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

function seal(key: Uint8Array, plainText: string) {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(CIPHER, key, iv)
  const sealed = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])
  return Buffer.concat([SEALED_PREFIX, iv, cipher.getAuthTag(), sealed])
}

function open(key: Uint8Array, value: Buffer) {
  if (!value.subarray(0, SEALED_PREFIX.byteLength).equals(SEALED_PREFIX)) {
    throw new HostSealedValueError({ reason: 'not-host-sealed' })
  }
  const body = value.subarray(SEALED_PREFIX.byteLength)
  try {
    const decipher = createDecipheriv(CIPHER, key, body.subarray(0, IV_BYTES))
    decipher.setAuthTag(body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
    const opened = Buffer.concat([
      decipher.update(body.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ])
    return opened.toString('utf8')
  } catch (cause) {
    throw new HostSealedValueError({ reason: 'does-not-open', cause })
  }
}

/**
 * Seals the Session Host's secrets (web search keys, MCP secrets and sign-ins, profile
 * credentials) with a random key in the owner-only secret store of `stateRoot` (ADR 0084), instead
 * of the operating system's keychain, which a Host on plain Node has none of. It keeps the
 * `SecureStorage` shape, so each store keeps its file format and only its sealing changes. The
 * key is read once per process; one that cannot be read or made yet is tried again on the next
 * call.
 */
export function makeHostSecretSealing(stateRoot: string) {
  let key: Promise<Uint8Array> | undefined
  function readKey() {
    key ??= Effect.runPromise(
      makeOwnerFileSecretStore(stateRoot).pipe(
        Effect.flatMap(hostKey),
        Effect.provide(NodeServices.layer),
      ),
    ).catch((error: unknown) => {
      key = undefined
      throw error
    })
    return key
  }
  const sealing: SecureStorageShape = {
    isAsyncEncryptionAvailable: () =>
      readKey().then(
        () => true,
        () => false,
      ),
    encryptStringAsync: async (plainText) => seal(await readKey(), plainText),
    decryptStringAsync: async (encrypted) => ({ result: open(await readKey(), encrypted) }),
  }
  return sealing
}

const sealings = new Map<string, SecureStorageShape>()

/** The sealing of `stateRoot`, by default this Host's own state root; one per state root. */
export function hostSecretSealing(stateRoot: string = appPaths.userData()) {
  let sealing = sealings.get(stateRoot)
  if (!sealing) {
    sealing = makeHostSecretSealing(stateRoot)
    sealings.set(stateRoot, sealing)
  }
  return sealing
}

/**
 * The sealing of this Host's own state root, found at each call: importing it reads no path, so
 * a module that holds it loads before the Host shell is bound.
 */
export const liveHostSecretSealing: SecureStorageShape = {
  isAsyncEncryptionAvailable: () => hostSecretSealing().isAsyncEncryptionAvailable(),
  encryptStringAsync: (plainText) => hostSecretSealing().encryptStringAsync(plainText),
  decryptStringAsync: (encrypted) => hostSecretSealing().decryptStringAsync(encrypted),
}
