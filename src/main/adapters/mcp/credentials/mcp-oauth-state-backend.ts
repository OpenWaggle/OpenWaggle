import * as Equal from 'effect/Equal'
import { isRecord } from '@shared/utils/validation'
import { retryOnceWhenProcessFileLockLost, withProcessFileLock } from '../process-file-lock'
import { setAsideStoreOfLostKey } from './mcp-oauth-lost-key'
import { keychainAnswer } from './mcp-oauth-keychain'
import { isMissing, type OwnLayer, OwnLayerFile } from './mcp-oauth-store-file'
import { readFileText } from '../../platform-file-access'
import { sha256 } from '../../platform/hashing'

/**
 * Storage for Pi's MCP OAuth state (`McpOAuthCredentialStore`), keyed as Pi keys it
 * (`<mcpNamespace(name)>|<url>`). Every call is asynchronous: the keychain is only reached through
 * Electron's asynchronous `safeStorage` calls, off the main thread.
 *
 * Reads merge two layers: Pi's `mcp-auth.json`, read-only, and OpenWaggle's encrypted store, which
 * wins per key. Writes go to the encrypted store only. Removing a key that only Pi's file has
 * records a tombstone with the hash of Pi's value, which hides it until Pi's file changes it (a
 * sign-in in the `pi` CLI), so OpenWaggle never edits Pi's file and a later Pi sign-in still shows.
 */

/** The asynchronous half of Pi's `AuthStorageBackend`, declared structurally. */
export interface McpOAuthStorageBackend {
  /**
   * Runs `fn` on the merged states and saves what it returns as `next`. Calls run one at a time, in
   * call order, so a call never reads states an earlier one is still changing.
   */
  withLockAsync<T>(
    fn: (current: string | undefined) => Promise<{ result: T; next?: string }>,
  ): Promise<T>
  /** Whether a write reaches the encrypted file; without encryption it lasts until the Host stops. */
  persistsWrites(): Promise<boolean>
}

/** Electron's asynchronous `safeStorage` calls (the `SecureStorage` port). */
export interface McpOAuthEncryption {
  readonly isAsyncEncryptionAvailable: () => Promise<boolean>
  readonly encryptStringAsync: (value: string) => Promise<Buffer>
  readonly decryptStringAsync: (value: Buffer) => Promise<{ readonly result: string }>
}

export interface McpOAuthStateBackendOptions {
  /** Pi's `~/.pi/agent/mcp-auth.json`. */
  readonly piAuthPath: string
  /** OpenWaggle's encrypted store, in this build's user data: each build has its own key. */
  readonly storePath: string
  /**
   * The store every build shared before it moved to user data. Copied over once when this build
   * can decrypt it, and never changed: another build may still need its own copy.
   */
  readonly legacyStorePath?: string
  readonly encryption: McpOAuthEncryption
  /** How long a write waits for another process holding the store's lock (2 s by default). */
  readonly lockWaitMs?: number
  readonly onWarning?: (message: string, context: Record<string, unknown>) => void
}

/** Pi's sign-in states by key; each server's state is Pi's to read. */
export type States = Record<string, unknown>

/** How long a write waits for another process's lock before it fails. */
const STORE_LOCK_WAIT_MS = 2_000

function hashValue(value: unknown) {
  return sha256(JSON.stringify(value), 'hex')
}

async function readPiStates(
  piAuthPath: string,
  warn: (message: string, context: Record<string, unknown>) => void,
) {
  let text: string
  try {
    text = await readFileText(piAuthPath)
  } catch (error) {
    if (!isMissing(error)) warn('Could not read Pi MCP credentials', { error: String(error) })
    return {}
  }
  if (!text.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : {}
  } catch (error) {
    warn('Pi MCP credentials are not valid JSON', { error: String(error) })
    return {}
  }
}

/** Pi's states that are not hidden by a tombstone still matching them. */
function visiblePiStates(pi: States, layer: OwnLayer) {
  return Object.fromEntries(
    Object.entries(pi).filter(([key, value]) => layer.tombstones[key] !== hashValue(value)),
  )
}

/**
 * Applies what changed between `merged` (what the caller read) and `next` to `layer`, recording
 * when each key it signs in or out was written (`OwnLayer.writtenAt`).
 */
function applyChanges(pi: States, layer: OwnLayer, merged: States, next: string) {
  const parsed: unknown = JSON.parse(next)
  const nextStates: States = isRecord(parsed) ? parsed : {}
  const visible = visiblePiStates(pi, layer)
  const writtenAt = Date.now()
  const written = (key: string) => {
    layer.writtenAt = { ...layer.writtenAt, [key]: writtenAt }
  }
  for (const [key, value] of Object.entries(nextStates)) {
    if (Equal.equals(value, merged[key])) continue
    layer.states[key] = value
    delete layer.tombstones[key]
    written(key)
  }
  for (const key of Object.keys(merged)) {
    if (key in nextStates) continue
    delete layer.states[key]
    if (key in visible) layer.tombstones[key] = hashValue(visible[key])
    written(key)
  }
  // A tombstone whose Pi value changed or disappeared no longer hides anything.
  for (const [key, hash] of Object.entries(layer.tombstones)) {
    if (!(key in pi) || hashValue(pi[key]) !== hash) delete layer.tombstones[key]
  }
}

export function createMcpOAuthStateBackend(options: McpOAuthStateBackendOptions) {
  let memoryLayer: OwnLayer | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const warn = (message: string, context: Record<string, unknown>) =>
    options.onWarning?.(message, context)
  const file = new OwnLayerFile(options, warn)

  /** A keychain that does not answer fails the call: keeping sign-ins in memory would lose them. */
  function encryptionAvailable() {
    return keychainAnswer(options.encryption, (encryption) =>
      encryption.isAsyncEncryptionAvailable(),
    )
  }

  async function readOwnLayer(encrypted: boolean) {
    if (encrypted) return file.read()
    memoryLayer ??= { states: {}, tombstones: {} }
    return memoryLayer
  }

  /**
   * Saves what the caller changed. Under the store's cross-process lock, the layer is read again
   * and only the changes are applied, so a sign-in another process saved meanwhile is kept; a
   * commit whose lock was lost applies them once more over the layer read again.
   */
  async function commit(encrypted: boolean, pi: States, merged: States, next: string) {
    if (!encrypted) {
      warn('Operating-system encryption is unavailable; MCP sign-ins last until the Host stops', {})
      memoryLayer ??= { states: {}, tombstones: {} }
      applyChanges(pi, memoryLayer, merged, next)
      return
    }
    await retryOnceWhenProcessFileLockLost(() =>
      withProcessFileLock(
        options.storePath,
        async () => {
          let layer = await file.read()
          // A store whose key is gone can never be read again; anything else may be read later.
          if (
            !layer &&
            (await setAsideStoreOfLostKey(options.storePath, options.encryption, warn))
          ) {
            layer = await file.read()
          }
          // Writing now would replace sign-ins this process cannot read.
          if (!layer) {
            throw new Error(
              'OpenWaggle MCP sign-ins cannot be decrypted right now, so this change was not saved.',
            )
          }
          applyChanges(pi, layer, merged, next)
          await file.write(layer)
        },
        { waitUntilAvailable: true, maxWaitMs: options.lockWaitMs ?? STORE_LOCK_WAIT_MS },
      ),
    )
  }

  async function snapshot() {
    const [encrypted, pi] = await Promise.all([
      encryptionAvailable(),
      readPiStates(options.piAuthPath, warn),
    ])
    const own = (await readOwnLayer(encrypted)) ?? { states: {}, tombstones: {} }
    const merged = { ...visiblePiStates(pi, own), ...own.states }
    const current = Object.keys(merged).length > 0 ? JSON.stringify(merged) : undefined
    return { encrypted, pi, merged, current }
  }

  return {
    withLockAsync<T>(fn: (current: string | undefined) => Promise<{ result: T; next?: string }>) {
      const operation = queue.then(async () => {
        const { encrypted, pi, merged, current } = await snapshot()
        const { result, next } = await fn(current)
        if (next !== undefined) await commit(encrypted, pi, merged, next)
        return result
      })
      queue = operation.catch(() => undefined)
      return operation
    },
    persistsWrites: encryptionAvailable,
  } satisfies McpOAuthStorageBackend
}
