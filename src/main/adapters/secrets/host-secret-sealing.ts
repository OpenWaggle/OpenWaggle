import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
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
/** Sealed values bind no additional data; GCM reads an empty one as none. */
const NO_ADDITIONAL_DATA = new Uint8Array(0)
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

function seal(key: Uint8Array, plainText: string) {
  const iv = randomBytes(IV_BYTES)
  const { ciphertext, tag } = aes256GcmSeal({
    key,
    iv,
    plaintext: new TextEncoder().encode(plainText),
    additionalData: NO_ADDITIONAL_DATA,
  })
  return Buffer.concat([SEALED_PREFIX, iv, tag, ciphertext])
}

function open(key: Uint8Array, value: Buffer) {
  if (!value.subarray(0, SEALED_PREFIX.byteLength).equals(SEALED_PREFIX)) {
    throw new HostSealedValueError({ reason: 'not-host-sealed' })
  }
  const body = value.subarray(SEALED_PREFIX.byteLength)
  try {
    const opened = aes256GcmOpen({
      key,
      iv: body.subarray(0, IV_BYTES),
      tag: body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES),
      ciphertext: body.subarray(IV_BYTES + TAG_BYTES),
    })
    return new TextDecoder().decode(opened)
  } catch (cause) {
    throw new HostSealedValueError({ reason: 'does-not-open', cause })
  }
}

/**
 * Seals the Session Host's secrets (web search keys, MCP secrets and sign-ins, profile
 * credentials) with a random key in the owner-only secret store of `stateRoot` (ADR 0090), instead
 * of the operating system's keychain, which a Host on plain Node has none of. It keeps the
 * `SecureStorage` shape, so each store keeps its file format and only its sealing changes. The
 * key is read once per process; one that cannot be read or made yet is tried again on the next
 * call.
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
