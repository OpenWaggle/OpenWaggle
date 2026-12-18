import { match } from '@diegogbrisa/ts-match'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { lenientStringRecordSchema } from '@shared/schemas/lenient'
import type {
  HostSecretImportItem,
  HostSecretImportResult,
} from '@shared/schemas/host-secret-import'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { appPaths } from '../../host-shell/app-paths'
import { createLogger } from '../../logger'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import {
  PROFILE_CREDENTIALS_DIRECTORY_NAME,
  validateProfileCredential,
} from '../../session-host/profile-credential-storage'
import type { OwnLayer } from '../mcp/credentials/mcp-oauth-store-file'
import { HOST_SEALED_FILE_NAMES } from './host-sealed-files'
import { hostSecretSealing } from './host-secret-sealing'
import { osPlatform } from '../platform/platform-info'
import { placeNewFile, syncDirectory } from './secret-file-placement'
import { fileModifiedMs, isNotFound } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'

const logger = createLogger('host-secrets/import')

const OWNER_DIRECTORY_MODE = 0o700
const OWNER_FILE_MODE = 0o600
/** A profile credential's file is named by the SHA-256 of its profile, in hex. */
const PROFILE_CREDENTIAL_IDENTITY = /^[0-9a-f]{64}$/u

/**
 * Where each kind of moved secret goes; true when it was saved, false when one was kept. With
 * `replaceUnchangedSince` (a file written again since its move, recorded at that time), the moved
 * value replaces one the Host has not written since then, by the entry's own time: a vault entry's
 * `updatedAt`, a sign-in's `writtenAt`, a credential file's modification time.
 */
export interface HostSecretImportTargets {
  readonly webSearchKey: (
    service: string,
    value: string,
    replaceUnchangedSince?: number,
  ) => Promise<boolean>
  readonly mcpSecret: (
    name: string,
    value: string,
    replaceUnchangedSince?: number,
  ) => Promise<boolean>
  readonly mcpOAuthLayer: (layer: OwnLayer, replaceUnchangedSince?: number) => Promise<boolean>
  readonly profileCredential: (
    identity: string,
    value: string,
    replaceUnchangedSince?: number,
  ) => Promise<boolean>
}

const ownLayerSchema = Schema.Struct({
  states: Schema.optionalKey(Schema.Unknown),
  tombstones: lenientStringRecordSchema,
})

function decodeOwnLayer(value: string) {
  const layer = decodeUnknownOrThrow(ownLayerSchema, JSON.parse(value))
  const decoded: OwnLayer = {
    states: isRecord(layer.states) ? { ...layer.states } : {},
    tombstones: { ...layer.tombstones },
  }
  return decoded
}

/**
 * Writes a moved profile credential sealed with the Host's key, unless the profile has a stored
 * credential already, rotated since: the file is placed with `placeNewFile` (linked, or where the
 * file system has no hard links renamed under a lock), so it is never replaced, and the folder is
 * synced after it, as the Host secret store does. With `replaceUnchangedSince` (the
 * keychain-sealed file was written again since its move, recorded at that time), a stored
 * credential last modified no later than that is renamed over instead; one the Host rotated
 * after the move is kept.
 */
export function importProfileCredentialFile(
  stateRoot: string,
  identity: string,
  value: string,
  replaceUnchangedSince?: number,
) {
  return Effect.gen(function* () {
    if (!PROFILE_CREDENTIAL_IDENTITY.test(identity)) {
      return yield* Effect.fail(new Error('A moved profile credential has an invalid name.'))
    }
    yield* Effect.try({ try: () => validateProfileCredential(value), catch: (cause) => cause })
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(stateRoot, PROFILE_CREDENTIALS_DIRECTORY_NAME)
    const target = path.join(
      directory,
      `${identity}${HOST_SEALED_FILE_NAMES.profileCredentialExtension}`,
    )
    const stored = yield* fs.stat(target).pipe(
      Effect.map(Option.some),
      Effect.catchIf(isNotFound, () => Effect.succeed(Option.none<FileSystem.File.Info>())),
    )
    const replace = Option.exists(
      stored,
      (info) =>
        replaceUnchangedSince !== undefined && fileModifiedMs(info) <= replaceUnchangedSince,
    )
    if (Option.isSome(stored) && !replace) return false
    const sealed = yield* Effect.tryPromise(() =>
      hostSecretSealing(stateRoot).seal({ store: 'profile-credential', name: identity }, value),
    )
    yield* fs.makeDirectory(directory, { recursive: true, mode: OWNER_DIRECTORY_MODE })
    // A folder made earlier, by an older version or a copy, may be open to others.
    if (osPlatform() !== 'win32') yield* fs.chmod(directory, OWNER_DIRECTORY_MODE)
    const temporary = `${target}.${globalThis.crypto.randomUUID()}.tmp`
    return yield* Effect.gen(function* () {
      // Synced before it is linked, so a crash never leaves an empty credential under its name.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(temporary, { flag: 'wx', mode: OWNER_FILE_MODE })
          yield* file.writeAll(sealed)
          yield* file.sync
        }),
      )
      yield* fs.chmod(temporary, OWNER_FILE_MODE)
      // Placed whole, and without `replace` never over a credential there, links or not.
      yield* replace ? fs.rename(temporary, target) : placeNewFile(fs, temporary, target)
      // So the new name survives a crash too (not on Windows, which cannot sync a folder).
      yield* syncDirectory(fs, directory)
      return true
    }).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === 'AlreadyExists',
        () => Effect.succeed(false),
      ),
      Effect.ensuring(fs.remove(temporary).pipe(Effect.ignore)),
    )
  })
}

const liveTargets: HostSecretImportTargets = {
  webSearchKey: async (service, value, replaceUnchangedSince) => {
    const { webSearchKeyStore } = await import('../web-search/web-search-key-store')
    return webSearchKeyStore().importKey(service, value, replaceUnchangedSince)
  },
  mcpSecret: async (name, value, replaceUnchangedSince) => {
    const { importMcpVaultSecret } = await import('../mcp/encrypted-mcp-secret-vault-service')
    return importMcpVaultSecret(name, value, replaceUnchangedSince)
  },
  mcpOAuthLayer: async (layer, replaceUnchangedSince) => {
    const { importOpenWaggleMcpOAuthLayer } = await import('../pi/mcp/openwaggle-mcp-credentials')
    return importOpenWaggleMcpOAuthLayer(layer, replaceUnchangedSince)
  },
  profileCredential: (identity, value, replaceUnchangedSince) =>
    runPlatformEffect(
      importProfileCredentialFile(
        sessionHostStateRoot(appPaths.userData()),
        identity,
        value,
        replaceUnchangedSince,
      ),
    ),
}

function importItem(item: HostSecretImportItem, targets: HostSecretImportTargets) {
  const since = item.replaceUnchangedSince
  return match(item.kind)
    .with('web-search-key', () => targets.webSearchKey(item.name, item.value, since))
    .with('mcp-secret', () => targets.mcpSecret(item.name, item.value, since))
    .with('mcp-oauth-layer', () => targets.mcpOAuthLayer(decodeOwnLayer(item.value), since))
    .with('profile-credential', () => targets.profileCredential(item.name, item.value, since))
    .exhaustive()
}

/**
 * Seals with the Host's key each secret the desktop app opened from an older version's keychain
 * files (ADR 0090), one after the other, and answers what it did with each. A secret the Host has
 * saved since keeps its own value, so sending the same items again changes nothing, unless an item
 * carries `replaceUnchangedSince`: its file was written again after it was moved, and its newer
 * value replaces what the Host has not written since that move. The first failure fails the whole
 * request and the desktop app sends every item again on its next start.
 */
export async function importHostSecrets(
  items: readonly HostSecretImportItem[],
  targets: HostSecretImportTargets = liveTargets,
) {
  const results: HostSecretImportResult[] = []
  for (const item of items) {
    const imported = await importItem(item, targets)
    results.push({ kind: item.kind, name: item.name, outcome: imported ? 'imported' : 'kept' })
  }
  logger.info('Moved keychain-sealed secrets into the Host secret store', {
    imported: results.filter((result) => result.outcome === 'imported').length,
    kept: results.filter((result) => result.outcome === 'kept').length,
  })
  return results
}
