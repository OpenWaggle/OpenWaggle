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
import * as Path from 'effect/Path'
import { appPaths } from '../../host-shell/app-paths'
import { createLogger } from '../../logger'
import { McpSecretVaultService } from '../../ports/mcp-secret-vault-service'
import { sessionHostStateRoot } from '../../boot/session-host-layout'
import {
  PROFILE_CREDENTIALS_DIRECTORY_NAME,
  validateProfileCredential,
} from '../../session-host/profile-credential-storage'
import type { OwnLayer } from '../mcp/credentials/mcp-oauth-store-file'
import { HOST_SEALED_FILE_NAMES } from './host-sealed-files'
import { hostSecretSealing } from './host-secret-sealing'
import { osPlatform } from '../platform/platform-info'
import { runPlatformEffect } from '../../platform/platform-services'

const logger = createLogger('host-secrets/import')

const OWNER_DIRECTORY_MODE = 0o700
const OWNER_FILE_MODE = 0o600
/** A profile credential's file is named by the SHA-256 of its profile, in hex. */
const PROFILE_CREDENTIAL_IDENTITY = /^[0-9a-f]{64}$/u

/** Where each kind of moved secret goes; true when it was saved, false when one was kept. */
export interface HostSecretImportTargets {
  readonly webSearchKey: (service: string, value: string) => Promise<boolean>
  readonly mcpSecret: (name: string, value: string) => Promise<boolean>
  readonly mcpOAuthLayer: (layer: OwnLayer) => Promise<boolean>
  readonly profileCredential: (identity: string, value: string) => Promise<boolean>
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
 * credential already, rotated since: the file is linked into place, so it is never replaced.
 */
export function importProfileCredentialFile(stateRoot: string, identity: string, value: string) {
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
    if (yield* fs.exists(target)) return false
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
      yield* fs.link(temporary, target)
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
  webSearchKey: async (service, value) => {
    const { webSearchKeyStore } = await import('../web-search/web-search-key-store')
    return webSearchKeyStore().importKey(service, value)
  },
  mcpSecret: async (name, value) => {
    const vault = await import('../mcp/encrypted-mcp-secret-vault-service')
    if (await vault.mcpVaultHasSecret(name)) return false
    await Effect.runPromise(
      Effect.flatMap(McpSecretVaultService, (service) => service.set({ name, value })).pipe(
        Effect.provide(vault.EncryptedMcpSecretVaultServiceLive),
      ),
    )
    return true
  },
  mcpOAuthLayer: async (layer) => {
    const { importOpenWaggleMcpOAuthLayer } = await import('../pi/mcp/openwaggle-mcp-credentials')
    return importOpenWaggleMcpOAuthLayer(layer)
  },
  profileCredential: (identity, value) =>
    runPlatformEffect(
      importProfileCredentialFile(sessionHostStateRoot(appPaths.userData()), identity, value),
    ),
}

function importItem(item: HostSecretImportItem, targets: HostSecretImportTargets) {
  return match(item.kind)
    .with('web-search-key', () => targets.webSearchKey(item.name, item.value))
    .with('mcp-secret', () => targets.mcpSecret(item.name, item.value))
    .with('mcp-oauth-layer', () => targets.mcpOAuthLayer(decodeOwnLayer(item.value)))
    .with('profile-credential', () => targets.profileCredential(item.name, item.value))
    .exhaustive()
}

/**
 * Seals with the Host's key each secret the desktop app opened from an older version's keychain
 * files (ADR 0090), one after the other, and answers what it did with each. A secret the Host has
 * saved since keeps its own value, so sending the same items again changes nothing. The first
 * failure fails the whole request and the desktop app sends every item again on its next start.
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
