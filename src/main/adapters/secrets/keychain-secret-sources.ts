import { MCP_CONFIG } from '@shared/constants/mcp'
import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import type { PlatformError } from 'effect/PlatformError'
import { SESSION_HOST_STATE_DIRECTORY } from '../../boot/session-host-layout'
import { createLogger } from '../../logger'
import { failureMessage, isNotFound as isMissingFile } from '../../platform/platform-file-errors'
import { PROFILE_CREDENTIALS_DIRECTORY_NAME } from '../../session-host/profile-credential-storage'
import { readVaultFile } from '../mcp/mcp-vault-file'
import { writeFileAtomically } from '../platform-file-access'
import { KEYCHAIN_SEALED_FILE_NAMES } from './host-sealed-files'

const logger = createLogger('host-secrets/keychain-move')

/** The desktop app's record of the keychain-sealed files it moved, in its user data. */
export const KEYCHAIN_SECRET_MOVE_RECORD_NAME = 'keychain-secret-move.json'
const RECORD_FILE_MODE = 0o600
export const MCP_DIRECTORY_NAME = 'mcp'

export type KeychainSecretSourceKind =
  | 'web-search-keys'
  | 'mcp-vault'
  | 'mcp-oauth-states'
  | 'profile-credential'

/** One file an older version sealed with the system keychain (ADR 0090). */
export interface KeychainSecretSource {
  readonly kind: KeychainSecretSourceKind
  readonly path: string
  /**
   * The store every build shared before ADR 0032: what this build's keychain cannot open is
   * another build's, not a value to enter again.
   */
  readonly shared: boolean
}

export interface KeychainSecretLocations {
  readonly userData: string
  /** `~/.openwaggle/mcp`, the MCP state every build shared before ADR 0032. */
  readonly sharedMcpDirectory: string
}

const movedSourceSchema = Schema.Struct({
  fileVersion: Schema.String,
  /**
   * When the Host confirmed the file's values, in epoch ms: what the Host has written since is its
   * own, and a later move of the file does not replace it. A record made before it was kept has
   * none, and that file's next move keeps every value the Host has.
   */
  movedAt: Schema.optionalKey(Schema.Number),
  unopened: Schema.Array(Schema.String),
})

const recordSchema = Schema.Struct({
  version: Schema.Literal(1),
  moved: Schema.Record(Schema.String, movedSourceSchema),
})

export type KeychainSecretMoveRecord = typeof recordSchema.Type

/** What the record keeps for one moved file. */
export type MovedKeychainSecretSource = typeof movedSourceSchema.Type

const EMPTY_RECORD: KeychainSecretMoveRecord = { version: 1, moved: {} }

function isNotFound(error: PlatformError) {
  return error.reason._tag === 'NotFound'
}

/** A file's identity and content version: a file written again, here or by a rollback, differs. */
export const keychainSourceVersion = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(filePath)
    const modified = Option.getOrElse(info.mtime, () => new Date(0)).getTime()
    return `${String(Option.getOrElse(info.ino, () => 0))}:${String(info.size)}:${String(modified)}`
  })

const existing = (filePath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.exists(filePath)
  })

/**
 * This build's store, or while it has none, the shared one it read before ADR 0090: the same
 * choice its keychain-sealed vault and sign-in store made.
 */
const ownOrShared = (kind: KeychainSecretSourceKind, own: string, shared: string) =>
  Effect.gen(function* () {
    if (yield* existing(own)) return [{ kind, path: own, shared: false }]
    if (yield* existing(shared)) return [{ kind, path: shared, shared: true }]
    const none: KeychainSecretSource[] = []
    return none
  })

/** The keychain-sealed files that exist now, whether moved or not. */
export const keychainSecretSources = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const sources: KeychainSecretSource[] = []
    const webSearchKeys = path.join(locations.userData, KEYCHAIN_SEALED_FILE_NAMES.webSearchKeys)
    if (yield* existing(webSearchKeys)) {
      sources.push({ kind: 'web-search-keys', path: webSearchKeys, shared: false })
    }
    const ownMcp = path.join(locations.userData, MCP_DIRECTORY_NAME)
    for (const [kind, name] of [
      ['mcp-vault', KEYCHAIN_SEALED_FILE_NAMES.mcpVault],
      ['mcp-oauth-states', KEYCHAIN_SEALED_FILE_NAMES.mcpOAuthStates],
    ] as const) {
      sources.push(
        ...(yield* ownOrShared(
          kind,
          path.join(ownMcp, name),
          path.join(locations.sharedMcpDirectory, name),
        )),
      )
    }
    const credentials = path.join(
      locations.userData,
      SESSION_HOST_STATE_DIRECTORY,
      PROFILE_CREDENTIALS_DIRECTORY_NAME,
    )
    const entries = yield* fs
      .readDirectory(credentials)
      .pipe(Effect.catchIf(isNotFound, () => Effect.succeed<readonly string[]>([])))
    for (const entry of entries.toSorted((left, right) => left.localeCompare(right))) {
      if (!entry.endsWith(KEYCHAIN_SEALED_FILE_NAMES.profileCredentialExtension)) continue
      sources.push({
        kind: 'profile-credential',
        path: path.join(credentials, entry),
        shared: false,
      })
    }
    return sources
  })

const recordPath = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return path.join(locations.userData, KEYCHAIN_SECRET_MOVE_RECORD_NAME)
  })

/** A record that cannot be read or parsed: said in the log, then read as empty. */
function corruptRecord(file: string, reason: string) {
  logger.warn(
    'The keychain move record cannot be read; every keychain-sealed file is moved again',
    {
      file,
      reason,
    },
  )
  return EMPTY_RECORD
}

/**
 * The record, empty when there is none. One that cannot be read or parsed is logged and read as
 * empty: moving again keeps every value the Host has.
 */
export const readKeychainSecretMoveRecord = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = yield* recordPath(locations)
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap((text) =>
        Effect.try(() => Schema.decodeUnknownOption(recordSchema)(JSON.parse(text))),
      ),
      Effect.map(Option.getOrElse(() => corruptRecord(file, 'it is not a keychain move record'))),
      Effect.catchIf(isMissingFile, () => Effect.succeed(EMPTY_RECORD)),
      Effect.catch((error) => Effect.sync(() => corruptRecord(file, failureMessage(error)))),
    )
  })

/**
 * Records one source as moved at `fileVersion`: a temporary file synced to disk and renamed over
 * the record, so a crash leaves the old record or the new one, never a move it forgot.
 */
export const recordKeychainSecretMoved = (
  locations: KeychainSecretLocations,
  source: KeychainSecretSource,
  moved: MovedKeychainSecretSource,
) =>
  Effect.gen(function* () {
    const record = yield* readKeychainSecretMoveRecord(locations)
    const next: KeychainSecretMoveRecord = {
      version: 1,
      moved: { ...record.moved, [source.path]: moved },
    }
    yield* writeFileAtomically(
      yield* recordPath(locations),
      `${JSON.stringify(next, null, MCP_CONFIG.JSON_INDENT_SPACES)}\n`,
      { mode: RECORD_FILE_MODE, durable: true },
    )
  })

/** The sources not moved yet, or written again since they were. */
export const pendingKeychainSecretSources = (locations: KeychainSecretLocations) =>
  Effect.gen(function* () {
    const record = yield* readKeychainSecretMoveRecord(locations)
    const sources = yield* keychainSecretSources(locations)
    const pending = yield* Effect.filter(sources, (source) =>
      keychainSourceVersion(source.path).pipe(
        Effect.map((version) => record.moved[source.path]?.fileVersion !== version),
        // Removed since it was listed: nothing left to move.
        Effect.catch(() => Effect.succeed(false)),
      ),
    )
    return pending
  })

/**
 * The names a pending source holds, read without the keychain, for the log of a Host the CLI
 * started before the desktop app has moved them (ADR 0090).
 */
export const keychainSourceNames = (source: KeychainSecretSource) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    if (source.kind === 'web-search-keys' || source.kind === 'mcp-vault') {
      const vault = yield* Effect.tryPromise(() => readVaultFile(source.path))
      return Object.keys(vault?.secrets ?? {})
    }
    if (source.kind === 'profile-credential') {
      return [path.basename(source.path, KEYCHAIN_SEALED_FILE_NAMES.profileCredentialExtension)]
    }
    return ['MCP sign-ins']
  })
