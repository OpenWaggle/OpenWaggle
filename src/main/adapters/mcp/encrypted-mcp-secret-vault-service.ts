import { MCP_CONFIG } from '@shared/constants/mcp'
import { Effect, Layer } from 'effect'
import { McpVaultError, toMcpVaultError } from '../../ports/mcp-errors'
import { McpSecretVaultService } from '../../ports/mcp-secret-vault-service'
import { HOST_SEALED_FILE_NAMES } from '../secrets/host-sealed-files'
import { liveHostSecretSealing } from '../secrets/host-secret-sealing'
import { deferredMcpSecret } from './config/mcp-deferred-secrets'
import {
  mcpBuildStateDirectory,
  sharedMcpStateDirectory,
} from './credentials/mcp-build-state-paths'
import {
  decrypt,
  encrypt,
  encryptionAvailable,
  type McpVaultEncryption,
} from './mcp-vault-encryption'
import {
  EMPTY_VAULT,
  readVaultFile,
  secretNotFound,
  summaries,
  type VaultEntry,
  type VaultFile,
  withImportedSecret,
  withSecret,
  writeVault,
} from './mcp-vault-file'
import { retryOnceWhenProcessFileLockLost, withProcessFileLock } from './process-file-lock'
import { platformPath } from '../../platform/platform-services'

function validateSecretName(name: string) {
  const normalized = name.trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(normalized)) {
    throw new McpVaultError({
      reason: 'validation',
      message:
        'MCP secret names must be 1-128 characters and use letters, numbers, dot, underscore, or dash.',
    })
  }
  return normalized
}

/** A keychain that does not answer, or cannot be used, says nothing about whose key sealed it. */
function rethrowUnavailableKeychain(error: unknown) {
  if (error instanceof McpVaultError && error.reason === 'encryption-unavailable') throw error
}

async function decryptsWith(encryption: McpVaultEncryption, name: string, entry: VaultEntry) {
  try {
    await decrypt(encryption, Buffer.from(entry.encryptedValue, 'base64'), name)
    return true
  } catch (error) {
    // Otherwise the takeover would drop this build's own secret as another build's.
    rethrowUnavailableKeychain(error)
    return false
  }
}

/** The shared pre-build vault; one that cannot be parsed has nothing to take over. */
async function readLegacyVault(legacyFilePath: string | undefined) {
  if (!legacyFilePath) return undefined
  return readVaultFile(legacyFilePath).catch((error: unknown) => {
    if (error instanceof SyntaxError || error instanceof McpVaultError) return undefined
    throw error
  })
}

/**
 * The entries of the shared pre-build vault this build's key opens; the others are another
 * build's. Throws when encryption is unavailable, so the takeover is not recorded as done.
 */
async function ownLegacySecrets(legacy: VaultFile, encryption: McpVaultEncryption) {
  await assertEncryptionAvailable(encryption)
  const entries = Object.entries(legacy.secrets)
  const opens = await Promise.all(
    entries.map(([name, entry]) => decryptsWith(encryption, name, entry)),
  )
  return Object.fromEntries(entries.filter((_, index) => opens[index]))
}

async function assertEncryptionAvailable(encryption: McpVaultEncryption) {
  if (!(await encryptionAvailable(encryption))) {
    throw new McpVaultError({
      reason: 'encryption-unavailable',
      message:
        'Operating-system encryption is unavailable, so OpenWaggle will not read or write MCP secrets.',
    })
  }
}

export interface EncryptedMcpSecretVaultOptions {
  /**
   * The vault every build shared before it moved to user data; it is never changed. While this
   * build has no vault, reads use it (names without decrypting, a value decrypted when resolved),
   * and the first save copies the secrets this build can decrypt.
   */
  readonly legacyFilePath?: string
}

/** A value to save, sealed before the vault's lock is taken, so a slow keychain never holds it. */
async function sealSecret(encryption: McpVaultEncryption, name: string, value: string) {
  await assertEncryptionAvailable(encryption)
  const normalized = validateSecretName(name)
  if (value.length === 0) {
    throw new McpVaultError({ reason: 'validation', message: 'MCP secret values cannot be empty.' })
  }
  const encryptedValue = (await encrypt(encryption, value, normalized)).toString('base64')
  return { normalized, encryptedValue }
}

export function createEncryptedMcpSecretVault(
  filePath: string,
  encryption: McpVaultEncryption = liveHostSecretSealing.mcpVault,
  options: EncryptedMcpSecretVaultOptions = {},
) {
  let writeQueue: Promise<void> = Promise.resolve()

  /**
   * This build's vault, or while it has none, the shared vault every build used before: its names
   * are read without decrypting anything, and an entry is decrypted only when it is resolved. Reads
   * keep no state, so a read never hides what a concurrent save or a later attempt takes over.
   */
  async function readVault() {
    const own = await readVaultFile(filePath)
    if (own) return { vault: own, shared: false }
    const legacy = await readLegacyVault(options.legacyFilePath)
    return { vault: legacy ?? EMPTY_VAULT, shared: legacy !== undefined }
  }

  /**
   * The vault a save starts from, under the vault's lock. The first save takes over the shared
   * vault's secrets this build's key opens; it fails, and records nothing, when it cannot decrypt.
   */
  async function vaultToChange() {
    const own = await readVaultFile(filePath)
    if (own) return own
    const legacy = await readLegacyVault(options.legacyFilePath)
    if (!legacy) return EMPTY_VAULT
    return { version: 1 as const, secrets: await ownLegacySecrets(legacy, encryption) }
  }

  /** Saves what `update` returns, nothing when it is the vault it got; again if the lock was lost. */
  async function mutate(update: (vault: VaultFile) => VaultFile | Promise<VaultFile>) {
    const mutation = writeQueue.then(() =>
      retryOnceWhenProcessFileLockLost(() =>
        withProcessFileLock(filePath, async () => {
          const current = await vaultToChange()
          const next = await update(current)
          if (next !== current) await writeVault(filePath, next)
          return summaries(next)
        }),
      ),
    )
    writeQueue = mutation.then(
      () => undefined,
      () => undefined,
    )
    return mutation
  }

  return {
    /** The secrets' names, without reading the keychain. */
    async list() {
      return summaries((await readVault()).vault)
    },
    /** Whether the vault holds `name`, without reading the keychain. */
    async has(name: string) {
      return (await readVault()).vault.secrets[validateSecretName(name)] !== undefined
    },
    async resolve(name: string) {
      const normalized = validateSecretName(name)
      const { vault, shared } = await readVault()
      const entry = vault.secrets[normalized]
      // A missing secret is known from the file: the keychain is not asked.
      if (!entry) throw secretNotFound(normalized)
      await assertEncryptionAvailable(encryption)
      try {
        return await decrypt(encryption, Buffer.from(entry.encryptedValue, 'base64'), normalized)
      } catch (error) {
        rethrowUnavailableKeychain(error)
        // A shared entry this build's key does not open is another build's secret: not found
        // here, said so, since Settings lists it (the shared names are read without decrypting).
        if (shared) {
          throw new McpVaultError({
            reason: 'secret-not-found',
            secretName: normalized,
            message: `MCP secret ${JSON.stringify(normalized)} was saved by another OpenWaggle build, which this one cannot read. Save it again under Settings > MCP > Secrets.`,
          })
        }
        throw new McpVaultError({
          reason: 'decryption-failed',
          secretName: normalized,
          message: `MCP secret ${JSON.stringify(normalized)} cannot be decrypted for this operating-system account.`,
        })
      }
    },
    async set(name: string, value: string) {
      const { normalized, encryptedValue } = await sealSecret(encryption, name, value)
      return mutate((vault) => withSecret(vault, normalized, encryptedValue))
    },
    /**
     * Saves a secret the desktop app moved from an older version's keychain-sealed vault (ADR
     * 0090): see `withImportedSecret`. True when it saved it, in either run of a lost lock's retry.
     */
    async importSecret(name: string, value: string, replaceUnchangedSince?: number) {
      const { normalized, encryptedValue } = await sealSecret(encryption, name, value)
      let imported = false
      await mutate((vault) => {
        const next = withImportedSecret(vault, normalized, encryptedValue, replaceUnchangedSince)
        imported ||= next !== vault
        return next
      })
      return imported
    },
    async remove(name: string) {
      const normalized = validateSecretName(name)
      return mutate((vault) => {
        const nextSecrets = { ...vault.secrets }
        delete nextSecrets[normalized]
        return { version: 1, secrets: nextSecrets }
      })
    },
  }
}

let liveVault: ReturnType<typeof createEncryptedMcpSecretVault> | undefined

/** This build's vault (ADR 0032), sealed with the Host's key; the desktop app moves the old ones (ADR 0090). */
function getLiveVault() {
  const path = platformPath()
  liveVault ??= createEncryptedMcpSecretVault(
    path.join(mcpBuildStateDirectory(), HOST_SEALED_FILE_NAMES.mcpVault),
    liveHostSecretSealing.mcpVault,
  )
  return liveVault
}

/** The names in this build's vault, read without decrypting. */
export async function listMcpVaultSecretNames() {
  return (await getLiveVault().list()).map((secret) => secret.name)
}

/**
 * A stamp per vault secret, read without decrypting: its name and when it was saved, so a
 * connection restarts once a secret it reads is saved again. A vault that cannot be listed stamps
 * by name only.
 */
export function mcpVaultSecretStamps() {
  // Listed on the first stamp asked for: a Run whose servers read no secret lists nothing.
  let saved: Promise<ReadonlyMap<string, number>> | undefined
  return async (name: string) => {
    saved ??= getLiveVault()
      .list()
      .then((secrets) => new Map(secrets.map((secret) => [secret.name, secret.updatedAt])))
      .catch(() => new Map())
    return `${name}@${String((await saved).get(name) ?? '')}`
  }
}

/** Saves a secret the desktop app moved into this build's vault (ADR 0090): see `importSecret`. */
export function importMcpVaultSecret(name: string, value: string, replaceUnchangedSince?: number) {
  return getLiveVault().importSecret(name, value, replaceUnchangedSince)
}

/** Whether this build's vault holds `name`, without reading the keychain. */
export function mcpVaultHasSecret(name: string) {
  return getLiveVault().has(name)
}

/** What stands for a vault secret a view only checks; its value is never shown or sent. */
const PRESENT_SECRET = 'vault-secret'

/**
 * A secret resolver for views (Settings' configuration and server states, the CLI) that only
 * report a missing secret: it checks the vault without decrypting, so a slow or prompting keychain
 * does not slow them down. A Run and a check still decrypt.
 */
export async function checkMcpVaultSecret(name: string) {
  if (await mcpVaultHasSecret(name)) return PRESENT_SECRET
  throw secretNotFound(name)
}

/**
 * A secret resolver for what connects to servers (a Run, Check connection, an MCP App): a present
 * secret becomes a deferred marker, read from the keychain only when the server is connected
 * (`resolveDeferredMcpSecrets`); a missing one is not found. Loading the configuration never
 * reads the keychain, so a keychain that does not answer only fails the connection that needs it.
 */
export async function deferredMcpVaultSecret(name: string) {
  if (!(await mcpVaultHasSecret(name))) throw secretNotFound(name)
  return deferredMcpSecret(name)
}

/** Whether the vault every build shared before still holds `name`, whatever key sealed it. */
export async function sharedMcpVaultHasSecret(name: string) {
  const shared = await readVaultFile(
    platformPath().join(sharedMcpStateDirectory(), MCP_CONFIG.GLOBAL_VAULT_FILE_NAME),
  ).catch(() => undefined)
  return shared?.secrets[name] !== undefined
}

/** Resolves a `{ "secret": name }` reference in OpenWaggle's MCP files before Pi sees them. */
export function resolveMcpVaultSecret(name: string) {
  return getLiveVault().resolve(name)
}

function toVaultError(error: unknown) {
  return error instanceof McpVaultError ? error : toMcpVaultError('io', error)
}

export const EncryptedMcpSecretVaultServiceLive = Layer.succeed(
  McpSecretVaultService,
  McpSecretVaultService.of({
    list: () => Effect.tryPromise({ try: () => getLiveVault().list(), catch: toVaultError }),
    resolve: (name) =>
      Effect.tryPromise({ try: () => getLiveVault().resolve(name), catch: toVaultError }),
    set: (input) =>
      Effect.tryPromise({
        try: () => getLiveVault().set(input.name, input.value),
        catch: toVaultError,
      }),
    remove: (input) =>
      Effect.tryPromise({ try: () => getLiveVault().remove(input.name), catch: toVaultError }),
  }),
)
