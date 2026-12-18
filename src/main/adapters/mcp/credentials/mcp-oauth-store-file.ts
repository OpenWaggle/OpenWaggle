/**
 * This build's encrypted MCP sign-in file (`oauth-states.json`): its format, decryption, atomic
 * writes, the decoded-layer cache, and taking over the store every build shared before.
 */
import * as Effect from 'effect/Effect'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { lenientRecord, lenientStringRecordSchema } from '@shared/schemas/lenient'
import { isRecord } from '@shared/utils/validation'
import { isKeychainTimeout, KeychainTimeoutError, keychainAnswer } from './mcp-oauth-keychain'
import type { McpOAuthEncryption, McpOAuthStateBackendOptions } from './mcp-oauth-state-backend'
import { readFileText, throughTemporaryFile, writeFileAtomically } from '../../platform-file-access'
import { fileStatus } from '../../protected-files/protected-files'
import {
  failureCode,
  failureMessage,
  isPlatformFailure,
  withFileSystem,
} from '../../../platform/platform-file-errors'
import { runPlatformEffect } from '../../../platform/platform-services'

type States = Record<string, unknown>

/** How a store read reports what it set aside or left in place; each detail is text. */
type StoreWarning = (message: string, context: Readonly<Record<string, string>>) => void

export interface OwnLayer {
  states: States
  /** Keys removed in OpenWaggle while Pi's file still has them, with the hash of Pi's value. */
  tombstones: Record<string, string>
  /**
   * When this store last signed each key in or out itself, in epoch ms, kept after a sign-out
   * too. A sign-in has no time of its own, so this is how a later move of an older version's
   * sign-ins (ADR 0090) tells one the Host changed since that move from one it did not; a key a
   * move brought in has none.
   */
  writtenAt?: Record<string, number>
}

const STORE_VERSION = 1
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const JSON_INDENT = 2

/** Nothing is at the path: a platform `NotFound`, or Node's `ENOENT` from `fileStatus`. */
export function isMissing(error: unknown) {
  return isPlatformFailure(error, 'NotFound') || failureCode(error) === 'ENOENT'
}

/** The store is sealed by a key this process cannot use now: another build's, or a refused keychain. */
export class StoreDecryptError extends Error {}

/** The timeout itself, unwrapped from the decryption failure that carries it. */
function keychainTimeout(error: Error) {
  return error.cause instanceof KeychainTimeoutError ? error.cause : error
}

async function decryptStore(encrypted: string, encryption: McpOAuthEncryption) {
  try {
    const sealed = Buffer.from(encrypted, 'base64')
    return (await keychainAnswer(encryption, () => encryption.decryptStringAsync(sealed))).result
  } catch (error) {
    throw new StoreDecryptError('OpenWaggle MCP sign-ins cannot be decrypted.', { cause: error })
  }
}

const storeFileSchema = Schema.Struct({
  version: Schema.Literal(STORE_VERSION),
  encrypted: Schema.String,
})

const ownLayerSchema = Schema.Struct({
  states: Schema.optionalKey(Schema.Unknown),
  tombstones: lenientStringRecordSchema,
  writtenAt: lenientRecord(Schema.Number),
})

export async function decodeOwnLayer(text: string, encryption: McpOAuthEncryption) {
  const file: unknown = JSON.parse(text)
  if (!Schema.is(storeFileSchema)(file)) {
    throw new Error('OpenWaggle MCP sign-in storage has an unsupported format.')
  }
  const decrypted: unknown = JSON.parse(await decryptStore(file.encrypted, encryption))
  if (!isRecord(decrypted)) throw new Error('OpenWaggle MCP sign-in storage is invalid.')
  const layer = decodeUnknownOrThrow(ownLayerSchema, decrypted)
  const result: OwnLayer = {
    states: isRecord(layer.states) ? { ...layer.states } : {},
    tombstones: { ...layer.tombstones },
    ...(Object.keys(layer.writtenAt).length === 0 ? {} : { writtenAt: { ...layer.writtenAt } }),
  }
  return result
}

/**
 * A store that decrypts but cannot be parsed would make every sign-in read fail. It is moved
 * aside, kept for recovery, and the store starts empty; Pi's own sign-ins still show. Logged once:
 * the next read finds no file. A store that does not decrypt is moved only by a save, and only
 * when its key is gone: see `mcp-oauth-lost-key.ts`.
 */
async function setAsideUnreadableStore(storePath: string, error: unknown, warn: StoreWarning) {
  const asidePath = `${storePath}.unreadable-${Date.now()}`
  try {
    await withFileSystem((fs) => fs.rename(storePath, asidePath))
  } catch (renameError) {
    throw new Error('OpenWaggle MCP sign-in storage could not be read or moved aside.', {
      cause: renameError,
    })
  }
  warn('OpenWaggle MCP sign-ins could not be read; they were moved aside and start empty', {
    error: error instanceof Error ? error.message : String(error),
    movedTo: asidePath,
  })
  const layer: OwnLayer = { states: {}, tombstones: {} }
  return layer
}

/** Writes the store file atomically, readable by this user only. */
async function writeStoreText(storePath: string, text: string) {
  await runPlatformEffect(
    writeFileAtomically(storePath, text, { mode: FILE_MODE, directoryMode: DIRECTORY_MODE }),
  )
}

/**
 * Creates the store only when it does not exist yet, atomically and without the store's lock (a
 * read may run under it): false when another process created it first, whose store is kept.
 */
function createStoreTextIfMissing(storePath: string, text: string) {
  return runPlatformEffect(
    throughTemporaryFile(
      storePath,
      text,
      { mode: FILE_MODE, directoryMode: DIRECTORY_MODE, removeAfter: 'always' },
      (fs, temporaryPath) =>
        fs.link(temporaryPath, storePath).pipe(
          Effect.as(true),
          Effect.catchIf(
            (error) => isPlatformFailure(error, 'AlreadyExists'),
            () => Effect.succeed(false),
          ),
        ),
    ),
  )
}

type LegacyStoreRead =
  | { readonly kind: 'taken'; readonly text: string; readonly layer: OwnLayer }
  /** No shared store, or one this build cannot open (another build's): nothing to take. */
  | { readonly kind: 'none' }
  /** The file could not be read right now: try again on the next read. */
  | { readonly kind: 'retry'; readonly error: string }

/** The shared pre-build store, with its decoded layer, when this build can open it. */
async function readLegacyStore(
  legacyStorePath: string,
  encryption: McpOAuthEncryption,
  warn: StoreWarning,
) {
  let text: string
  try {
    text = await readFileText(legacyStorePath)
  } catch (error) {
    if (isMissing(error)) {
      const read: LegacyStoreRead = { kind: 'none' }
      return read
    }
    const read: LegacyStoreRead = { kind: 'retry', error: failureMessage(error) }
    return read
  }
  try {
    const read: LegacyStoreRead = {
      kind: 'taken',
      text,
      layer: await decodeOwnLayer(text, encryption),
    }
    return read
  } catch (error) {
    // A keychain that did not answer says nothing about whose store it is: the read fails, and a
    // prompt answered later still takes it over.
    if (isKeychainTimeout(error)) throw keychainTimeout(error)
    warn('The shared MCP sign-in store is not this build’s; it was left in place', {
      error: error instanceof Error ? error.message : String(error),
    })
    const read: LegacyStoreRead = { kind: 'none' }
    return read
  }
}

/**
 * The store file's version: inode, size, and modification and change times with Node's fraction
 * of a millisecond (main's `mtimeMs`), so a same-size rewrite in place within one millisecond is a
 * new version. Effect's `File.Info` keeps whole milliseconds only.
 */
async function fileVersion(filePath: string) {
  const status = await fileStatus(filePath)
  return `${status.inode}:${status.size}:${status.modifiedMs}:${status.changedMs}`
}

/**
 * This build's encrypted layer on disk. A Pi token read asks for it on every MCP request, so the
 * decoded layer is kept while the file is unchanged (same inode, size, and mtime) and decrypted
 * again only after a write, here or in another process.
 */
export class OwnLayerFile {
  private cached: { readonly version: string; readonly layer: OwnLayer } | undefined
  private legacyChecked = false
  /** The last read failure warned about: Pi reads the token on every request. */
  private legacyRetryWarning: string | undefined

  private readonly options: McpOAuthStateBackendOptions
  private readonly warn: StoreWarning

  constructor(options: McpOAuthStateBackendOptions, warn: StoreWarning) {
    this.options = options
    this.warn = warn
  }

  /**
   * The layer, or undefined while it cannot be decrypted (left untouched until then). A keychain
   * that did not answer fails the read instead: read as no sign-ins, it would send Pi to ask for a
   * new sign-in although the stored one is fine. Pi tries a failed connection again on its next
   * call.
   */
  async read(): Promise<OwnLayer | undefined> {
    let version: string
    try {
      version = await fileVersion(this.options.storePath)
    } catch (error) {
      if (!isMissing(error)) throw error
      return this.takeLegacyStore()
    }
    if (this.cached?.version === version) return structuredClone(this.cached.layer)
    const text = await readFileText(this.options.storePath)
    try {
      const layer = await decodeOwnLayer(text, this.options.encryption)
      this.cached = { version, layer: structuredClone(layer) }
      return layer
    } catch (error) {
      if (isKeychainTimeout(error)) throw keychainTimeout(error)
      if (error instanceof StoreDecryptError) return undefined
      return setAsideUnreadableStore(this.options.storePath, error, this.warn)
    }
  }

  async write(layer: OwnLayer) {
    const encrypted = (
      await keychainAnswer(this.options.encryption, (encryption) =>
        encryption.encryptStringAsync(JSON.stringify(layer)),
      )
    ).toString('base64')
    await writeStoreText(
      this.options.storePath,
      `${JSON.stringify({ version: STORE_VERSION, encrypted }, null, JSON_INDENT)}\n`,
    )
    this.cached = {
      version: await fileVersion(this.options.storePath),
      layer: structuredClone(layer),
    }
  }

  /**
   * Done once per process when it finishes: a store this build cannot open stays the other
   * build's, but one that could not be read is tried again on the next read.
   */
  private async takeLegacyStore(): Promise<OwnLayer | undefined> {
    const { legacyStorePath } = this.options
    const legacy =
      this.legacyChecked || !legacyStorePath
        ? { kind: 'none' as const }
        : await readLegacyStore(legacyStorePath, this.options.encryption, this.warn)
    // Undefined, like a store that cannot be decrypted: nothing is read, and no write is saved.
    if (legacy.kind === 'retry') {
      if (this.legacyRetryWarning !== legacy.error) {
        this.legacyRetryWarning = legacy.error
        this.warn('The shared MCP sign-in store could not be read; it is tried again', {
          error: legacy.error,
        })
      }
      return undefined
    }
    this.legacyChecked = true
    if (legacy.kind !== 'taken') return { states: {}, tombstones: {} }
    // Another process of this build may have saved a sign-in since this one found no store.
    if (!(await createStoreTextIfMissing(this.options.storePath, legacy.text))) return this.read()
    return legacy.layer
  }
}
