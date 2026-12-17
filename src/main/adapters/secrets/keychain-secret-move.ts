import type {
  HostSecretImportItem,
  HostSecretImportResult,
} from '@shared/schemas/host-secret-import'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { createLogger } from '../../logger'
import { platformPath } from '../../platform/platform-services'
import type { SecureStorageShape } from '../../ports/desktop-shell/secure-storage'
import { McpVaultError } from '../../ports/mcp-errors'
import { isKeychainTimeout } from '../mcp/credentials/mcp-oauth-keychain'
import { decodeOwnLayer } from '../mcp/credentials/mcp-oauth-store-file'
import { decrypt, encryptionAvailable } from '../mcp/mcp-vault-encryption'
import { readVaultFile } from '../mcp/mcp-vault-file'
import { KEYCHAIN_SEALED_FILE_NAMES } from './host-sealed-files'
import {
  type KeychainSecretLocations,
  type KeychainSecretSource,
  keychainSourceVersion,
  pendingKeychainSecretSources,
  recordKeychainSecretMoved,
} from './keychain-secret-sources'

const logger = createLogger('host-secrets/keychain-move')

/** What the move needs: the desktop app's keychain and its connection to the Session Host. */
export interface KeychainSecretMoveDependencies {
  readonly locations: KeychainSecretLocations
  readonly keychain: SecureStorageShape
  readonly send: (
    items: readonly HostSecretImportItem[],
  ) => Promise<readonly HostSecretImportResult[]>
}

/** The keychain did not answer, or is locked: the source is tried again on the next start. */
export class KeychainUnavailableError extends Error {}

/** The Session Host did not confirm every secret it was sent: the file is moved again next start. */
export class KeychainMoveUnconfirmedError extends Error {}

const itemKey = (item: { readonly kind: string; readonly name: string }) =>
  JSON.stringify([item.kind, item.name])

/** Fails unless the Host's `results` answer for each of `items`, by kind and name. */
function confirmEveryItem(
  items: readonly HostSecretImportItem[],
  results: readonly HostSecretImportResult[],
) {
  const answered = new Set(results.map(itemKey))
  const unconfirmed = items.filter((item) => !answered.has(itemKey(item)))
  if (unconfirmed.length > 0) {
    throw new KeychainMoveUnconfirmedError(
      `The Session Host did not confirm ${unconfirmed.map((item) => `${item.kind} ${item.name}`).join(', ')}.`,
    )
  }
}

/** A value the keychain refused to open, as opposed to one it could not be asked about now. */
function refusedByKeychain(error: unknown) {
  if (isKeychainTimeout(error)) return false
  return !(error instanceof McpVaultError && error.reason === 'encryption-unavailable')
}

interface OpenedSource {
  readonly items: readonly HostSecretImportItem[]
  /** Names the keychain would not open: Settings asks for them again. */
  readonly unopened: readonly string[]
}

async function openValue(keychain: SecureStorageShape, sealed: Buffer, name: string) {
  try {
    return { opened: true as const, value: await decrypt(keychain, sealed, name) }
  } catch (error) {
    if (!refusedByKeychain(error)) {
      throw new KeychainUnavailableError('The system keychain did not answer.', { cause: error })
    }
    return { opened: false as const }
  }
}

async function openVaultSource(
  source: KeychainSecretSource,
  keychain: SecureStorageShape,
  kind: 'web-search-key' | 'mcp-secret',
) {
  const vault = await readVaultFile(source.path)
  const items: HostSecretImportItem[] = []
  const unopened: string[] = []
  for (const [name, entry] of Object.entries(vault?.secrets ?? {})) {
    const opened = await openValue(keychain, Buffer.from(entry.encryptedValue, 'base64'), name)
    if (opened.opened) {
      items.push({ kind, name, value: opened.value })
      continue
    }
    // In the store every build shared, a value this build cannot open is another build's.
    if (!source.shared) unopened.push(name)
  }
  const result: OpenedSource = { items, unopened }
  return result
}

async function openOAuthSource(
  source: KeychainSecretSource,
  keychain: SecureStorageShape,
  text: string,
) {
  try {
    const layer = await decodeOwnLayer(text, keychain)
    const result: OpenedSource = {
      items: [{ kind: 'mcp-oauth-layer', name: 'oauth-states', value: JSON.stringify(layer) }],
      unopened: [],
    }
    return result
  } catch (error) {
    const cause = error instanceof Error && error.cause !== undefined ? error.cause : error
    if (isKeychainTimeout(error) || !refusedByKeychain(cause)) {
      throw new KeychainUnavailableError('The system keychain did not answer.', { cause: error })
    }
    const result: OpenedSource = { items: [], unopened: source.shared ? [] : ['MCP sign-ins'] }
    return result
  }
}

async function openCredentialSource(
  source: KeychainSecretSource,
  keychain: SecureStorageShape,
  sealed: Uint8Array,
) {
  const identity = platformPath().basename(
    source.path,
    KEYCHAIN_SEALED_FILE_NAMES.profileCredentialExtension,
  )
  const opened = await openValue(keychain, Buffer.from(sealed), identity)
  const result: OpenedSource = opened.opened
    ? { items: [{ kind: 'profile-credential', name: identity, value: opened.value }], unopened: [] }
    : { items: [], unopened: [`profile credential ${identity}`] }
  return result
}

const openSource = (source: KeychainSecretSource, keychain: SecureStorageShape) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const opening = (open: () => Promise<OpenedSource>) =>
      Effect.tryPromise({ try: open, catch: (cause) => cause })
    if (source.kind === 'web-search-keys') {
      return yield* opening(() => openVaultSource(source, keychain, 'web-search-key'))
    }
    if (source.kind === 'mcp-vault') {
      return yield* opening(() => openVaultSource(source, keychain, 'mcp-secret'))
    }
    if (source.kind === 'mcp-oauth-states') {
      const text = yield* fs.readFileString(source.path)
      return yield* opening(() => openOAuthSource(source, keychain, text))
    }
    const sealed = yield* fs.readFile(source.path)
    return yield* opening(() => openCredentialSource(source, keychain, sealed))
  })

/**
 * Moves the Session Host's keychain-sealed secrets (ADR 0090): for each file not recorded as
 * moved, the desktop app opens its values with the keychain, the Host seals and saves each with
 * its own key and confirms it, and only once every value sent is confirmed is the file recorded. A move stopped part way (the
 * app quits, the Host restarts, the keychain does not answer) leaves the rest unrecorded and
 * continues on the next start; the Host keeps what it saved since, so sending a value again
 * changes nothing. The keychain-sealed files themselves are never changed, so a rollback reads
 * them still.
 */
export const moveKeychainSecrets = (dependencies: KeychainSecretMoveDependencies) =>
  Effect.gen(function* () {
    const pending = yield* pendingKeychainSecretSources(dependencies.locations)
    const outcome: { moved: string[]; unopened: string[] } = { moved: [], unopened: [] }
    if (pending.length === 0) return outcome
    const available = yield* Effect.tryPromise(() => encryptionAvailable(dependencies.keychain))
    if (!available) {
      return yield* Effect.fail(new KeychainUnavailableError('The system keychain is unavailable.'))
    }
    for (const source of pending) {
      // Read first: a file written again while it is opened is moved again on the next start.
      const fileVersion = yield* keychainSourceVersion(source.path)
      const opened = yield* openSource(source, dependencies.keychain)
      if (opened.items.length > 0) {
        // Recorded only once the Host answered for every value it was sent.
        yield* Effect.tryPromise({
          try: async () => confirmEveryItem(opened.items, await dependencies.send(opened.items)),
          catch: (cause) => cause,
        })
      }
      yield* recordKeychainSecretMoved(dependencies.locations, source, {
        fileVersion,
        unopened: opened.unopened,
      })
      outcome.moved.push(source.path)
      outcome.unopened.push(...opened.unopened)
    }
    if (outcome.unopened.length > 0) {
      logger.warn('Secrets an older version saved could not be opened; enter them again', {
        names: outcome.unopened,
      })
    }
    return outcome
  })
