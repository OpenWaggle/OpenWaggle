/**
 * This build's encrypted MCP sign-in file (`oauth-states.json`): its format, decryption, atomic
 * writes, the decoded-layer cache, and taking over the store every build shared before.
 */
import { randomUUID } from 'node:crypto'
import { link, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { lenientStringRecordSchema } from '@shared/schemas/lenient'
import { isRecord } from '@shared/utils/validation'
import type { McpOAuthEncryption, McpOAuthStateBackendOptions } from './mcp-oauth-state-backend'

type States = Record<string, unknown>

/** How a store read reports what it set aside or left in place; each detail is text. */
type StoreWarning = (message: string, context: Readonly<Record<string, string>>) => void

export interface OwnLayer {
  states: States
  /** Keys removed in OpenWaggle while Pi's file still has them, with the hash of Pi's value. */
  tombstones: Record<string, string>
}

const STORE_VERSION = 1
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const JSON_INDENT = 2

export function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** The store is sealed by a key this process cannot use now: another build's, or a refused keychain. */
export class StoreDecryptError extends Error {}

async function decryptStore(encrypted: string, encryption: McpOAuthEncryption) {
  try {
    return (await keychainAnswer(encryption.decryptStringAsync(Buffer.from(encrypted, 'base64'))))
      .result
  } catch (error) {
    throw new StoreDecryptError('OpenWaggle MCP sign-ins cannot be decrypted.', { cause: error })
  }
}

/**
 * How long a keychain call may take. Without a login keychain, or with a prompt nobody answers,
 * macOS never returns from it; the read or save fails instead of holding the store's queue.
 */
export const MCP_OAUTH_KEYCHAIN_TIMEOUT_MS = 20_000

/** The keychain did not answer: nothing is known about the data, so a read is tried again. */
export class KeychainTimeoutError extends Error {}

export function isKeychainTimeout(error: unknown): error is Error {
  return (
    error instanceof KeychainTimeoutError ||
    (error instanceof Error && error.cause instanceof KeychainTimeoutError)
  )
}

/** The timeout itself, unwrapped from the decryption failure that carries it. */
function keychainTimeout(error: Error) {
  return error.cause instanceof KeychainTimeoutError ? error.cause : error
}

/** The keychain's answer, or a failure once `MCP_OAUTH_KEYCHAIN_TIMEOUT_MS` has passed. */
export async function keychainAnswer<T>(operation: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new KeychainTimeoutError('The system keychain did not answer in time.')),
      MCP_OAUTH_KEYCHAIN_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

const storeFileSchema = Schema.Struct({
  version: Schema.Literal(STORE_VERSION),
  encrypted: Schema.String,
})

const ownLayerSchema = Schema.Struct({
  states: Schema.optionalKey(Schema.Unknown),
  tombstones: lenientStringRecordSchema,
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
    await rename(storePath, asidePath)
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
  await mkdir(path.dirname(storePath), { recursive: true, mode: DIRECTORY_MODE })
  const temporaryPath = `${storePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, text, { mode: FILE_MODE })
    await rename(temporaryPath, storePath)
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }
}

/**
 * Creates the store only when it does not exist yet, atomically and without the store's lock (a
 * read may run under it): false when another process created it first, whose store is kept.
 */
async function createStoreTextIfMissing(storePath: string, text: string) {
  await mkdir(path.dirname(storePath), { recursive: true, mode: DIRECTORY_MODE })
  const temporaryPath = `${storePath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, text, { mode: FILE_MODE })
    await link(temporaryPath, storePath)
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false
    throw error
  } finally {
    await rm(temporaryPath, { force: true })
  }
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
    text = await readFile(legacyStorePath, 'utf8')
  } catch (error) {
    if (isMissing(error)) {
      const read: LegacyStoreRead = { kind: 'none' }
      return read
    }
    const read: LegacyStoreRead = {
      kind: 'retry',
      error: error instanceof Error ? error.message : String(error),
    }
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

async function fileVersion(filePath: string) {
  const stats = await stat(filePath)
  return `${stats.ino}:${stats.size}:${stats.mtimeMs}`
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
    const text = await readFile(this.options.storePath, 'utf8')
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
      await keychainAnswer(this.options.encryption.encryptStringAsync(JSON.stringify(layer)))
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
