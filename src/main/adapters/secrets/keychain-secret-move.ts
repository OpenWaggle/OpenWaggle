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
import { decrypt, encrypt, encryptionAvailable } from '../mcp/mcp-vault-encryption'
import { readVaultFile } from '../mcp/mcp-vault-file'
import { KEYCHAIN_SEALED_FILE_NAMES } from './host-sealed-files'
import {
  type KeychainSecretLocations,
  type KeychainSecretSource,
  keychainSourceVersion,
  type MovedKeychainSecretSource,
  pendingKeychainSecretSources,
  readKeychainSecretMoveRecord,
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

/** The name the keychain probe seals its value under; the keychain ignores it. */
const KEYCHAIN_PROBE_NAME = 'keychain-move-probe'

/** Whether the keychain seals and opens a new value right now: it answers, and lets us use it. */
async function sealsAndOpens(keychain: SecureStorageShape) {
  const probe = globalThis.crypto.randomUUID()
  try {
    const sealed = await encrypt(keychain, probe, KEYCHAIN_PROBE_NAME)
    return (await decrypt(keychain, sealed, KEYCHAIN_PROBE_NAME)) === probe
  } catch {
    return false
  }
}

/** The desktop app's keychain during one move. */
interface MoveKeychain {
  readonly keychain: SecureStorageShape
  /** Whether it seals and opens a new value, asked once, when a first value does not open. */
  readonly works: () => Promise<boolean>
}

function moveKeychain(keychain: SecureStorageShape) {
  let works: Promise<boolean> | undefined
  const answered: MoveKeychain = { keychain, works: () => (works ??= sealsAndOpens(keychain)) }
  return answered
}

/**
 * Returns when `error` is a value the keychain cannot open: it refused it while it seals and opens
 * a new one. Otherwise the keychain did not answer, was denied or is unavailable, and the move
 * stops, recording nothing for the file, so it is tried again on the next start.
 */
async function assertCannotOpen(keychain: MoveKeychain, error: unknown) {
  if (refusedByKeychain(error) && (await keychain.works())) return
  throw new KeychainUnavailableError('The system keychain did not answer, or was not allowed.', {
    cause: error,
  })
}

interface OpenedSource {
  readonly items: readonly HostSecretImportItem[]
  /** Names the keychain cannot open: Settings asks for them again. */
  readonly unopened: readonly string[]
}

async function openValue(keychain: MoveKeychain, sealed: Buffer, name: string) {
  try {
    return { opened: true as const, value: await decrypt(keychain.keychain, sealed, name) }
  } catch (error) {
    await assertCannotOpen(keychain, error)
    return { opened: false as const }
  }
}

async function openVaultSource(
  source: KeychainSecretSource,
  keychain: MoveKeychain,
  kind: 'web-search-key' | 'mcp-secret',
  previous: MovedKeychainSecretSource | undefined,
) {
  const vault = await readVaultFile(source.path)
  const items: HostSecretImportItem[] = []
  const unopened: string[] = []
  const since = previous?.movedAt
  const unopenedBefore = new Set(previous?.unopened)
  for (const [name, entry] of Object.entries(vault?.secrets ?? {})) {
    // Moved already and not saved again since: the Host keeps what it has, a value it removed
    // stays removed, and a name the keychain could not open stays unopened.
    if (since !== undefined && entry.updatedAt <= since) {
      if (unopenedBefore.has(name)) unopened.push(name)
      continue
    }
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

async function openOAuthSource(source: KeychainSecretSource, keychain: MoveKeychain, text: string) {
  try {
    const layer = await decodeOwnLayer(text, keychain.keychain)
    const result: OpenedSource = {
      items: [{ kind: 'mcp-oauth-layer', name: 'oauth-states', value: JSON.stringify(layer) }],
      unopened: [],
    }
    return result
  } catch (error) {
    const cause = error instanceof Error && error.cause !== undefined ? error.cause : error
    await assertCannotOpen(keychain, isKeychainTimeout(error) ? error : cause)
    const result: OpenedSource = { items: [], unopened: source.shared ? [] : ['MCP sign-ins'] }
    return result
  }
}

async function openCredentialSource(
  source: KeychainSecretSource,
  keychain: MoveKeychain,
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

const openSource = (
  source: KeychainSecretSource,
  keychain: MoveKeychain,
  previous: MovedKeychainSecretSource | undefined,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const opening = (open: () => Promise<OpenedSource>) =>
      Effect.tryPromise({ try: open, catch: (cause) => cause })
    if (source.kind === 'web-search-keys') {
      return yield* opening(() => openVaultSource(source, keychain, 'web-search-key', previous))
    }
    if (source.kind === 'mcp-vault') {
      return yield* opening(() => openVaultSource(source, keychain, 'mcp-secret', previous))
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
 * its own key and confirms it, and only once every value sent is confirmed is the file recorded. A
 * value is recorded as unopened only when the keychain refuses it while it seals and opens a new
 * one. A move stopped part way (the app quits, the Host restarts, the keychain does not answer or
 * is denied) leaves the rest unrecorded and continues on the next start; the Host keeps what it
 * saved since, so sending a value again changes nothing. The keychain-sealed files themselves are
 * never changed, so a rollback reads them still. A file a rolled-back version wrote to after its
 * recorded move is moved again: from a vault only the entries saved after that move, and each
 * value replaces the Host's only where the Host has not written it since the move.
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
    const keychain = moveKeychain(dependencies.keychain)
    const record = yield* readKeychainSecretMoveRecord(dependencies.locations)
    for (const source of pending) {
      // Read first: a file written again while it is opened is moved again on the next start.
      const fileVersion = yield* keychainSourceVersion(source.path)
      const previous = record.moved[source.path]
      const opened = yield* openSource(source, keychain, previous)
      // Moved before and written since, by a rolled-back version: its newer values replace the
      // Host's, but only those the Host has not written since that move.
      const since = previous?.movedAt
      const items =
        since === undefined
          ? opened.items
          : opened.items.map((item) => ({ ...item, replaceUnchangedSince: since }))
      if (items.length > 0) {
        // Recorded only once the Host answered for every value it was sent.
        yield* Effect.tryPromise({
          try: async () => confirmEveryItem(items, await dependencies.send(items)),
          catch: (cause) => cause,
        })
      }
      // Taken after the Host saved them, so its own saves of this move are no later; a Host write
      // in the moment between counts as the move's.
      yield* recordKeychainSecretMoved(dependencies.locations, source, {
        fileVersion,
        movedAt: Date.now(),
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
