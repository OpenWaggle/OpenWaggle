/** The vault file's format: parsing, reading, and atomic writes. Nothing here decrypts. */
import { MCP_CONFIG } from '@shared/constants/mcp'
import type { McpSecretSummary } from '@shared/types/mcp'
import { Schema } from '@shared/schema'
import { isRecord } from '@shared/utils/validation'
import { Option } from 'effect'
import { McpVaultError } from '../../ports/mcp-errors'
import { readFileText, writeFileAtomically } from '../platform-file-access'
import { isPlatformFailure } from '../../platform/platform-file-errors'
import { runPlatformEffect } from '../../platform/platform-services'

export interface VaultEntry {
  readonly encryptedValue: string
  readonly createdAt: number
  readonly updatedAt: number
}

export interface VaultFile {
  readonly version: 1
  readonly secrets: Readonly<Record<string, VaultEntry>>
}

const VAULT_DIRECTORY_MODE = 0o700
const VAULT_FILE_MODE = 0o600

export function isEnoent(error: unknown) {
  return isPlatformFailure(error, 'NotFound')
}

function parseVaultEntry(name: string, value: unknown) {
  if (!isRecord(value)) {
    throw new McpVaultError({
      reason: 'io',
      message: `OpenWaggle MCP vault entry ${JSON.stringify(name)} is invalid.`,
    })
  }
  const { encryptedValue, createdAt, updatedAt } = value
  if (
    typeof encryptedValue !== 'string' ||
    typeof createdAt !== 'number' ||
    typeof updatedAt !== 'number'
  ) {
    throw new McpVaultError({
      reason: 'io',
      message: `OpenWaggle MCP vault entry ${JSON.stringify(name)} is invalid.`,
    })
  }
  const entry: VaultEntry = { encryptedValue, createdAt, updatedAt }
  return entry
}

const vaultFileSchema = Schema.Struct({
  version: Schema.optionalKey(Schema.Unknown),
  secrets: Schema.optionalKey(Schema.Unknown),
})

function parseVault(raw: string) {
  const parsed = Schema.decodeUnknownOption(vaultFileSchema)(JSON.parse(raw))
  if (Option.isNone(parsed) || parsed.value.version !== 1) {
    throw new McpVaultError({
      reason: 'io',
      message: 'OpenWaggle MCP vault has an unsupported format.',
    })
  }
  const encryptedSecrets = parsed.value.secrets
  if (!isRecord(encryptedSecrets)) {
    throw new McpVaultError({
      reason: 'io',
      message: 'OpenWaggle MCP vault is missing its encrypted secret map.',
    })
  }
  const secrets: Record<string, VaultEntry> = {}
  for (const [name, value] of Object.entries(encryptedSecrets)) {
    secrets[name] = parseVaultEntry(name, value)
  }
  const file: VaultFile = { version: 1, secrets }
  return file
}

export const EMPTY_VAULT: VaultFile = { version: 1, secrets: {} }

/** The vault at `filePath`, or undefined when there is none yet. */
export async function readVaultFile(filePath: string) {
  try {
    return parseVault(await readFileText(filePath))
  } catch (error) {
    if (isEnoent(error)) return undefined
    throw error
  }
}

export async function writeVault(filePath: string, vault: VaultFile) {
  await runPlatformEffect(
    writeFileAtomically(
      filePath,
      `${JSON.stringify(vault, null, MCP_CONFIG.JSON_INDENT_SPACES)}\n`,
      { mode: VAULT_FILE_MODE, directoryMode: VAULT_DIRECTORY_MODE },
    ),
  )
}

export function summaries(vault: VaultFile) {
  const summary: McpSecretSummary[] = Object.entries(vault.secrets)
    .map(([name, entry]) => ({ name, createdAt: entry.createdAt, updatedAt: entry.updatedAt }))
    .sort((left, right) => left.name.localeCompare(right.name))
  return summary
}

/** `vault` with `name` set to `encryptedValue`, saved now. */
export function withSecret(vault: VaultFile, name: string, encryptedValue: string) {
  const timestamp = Date.now()
  const existing = vault.secrets[name]
  const next: VaultFile = {
    version: 1,
    secrets: {
      ...vault.secrets,
      [name]: { encryptedValue, createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp },
    },
  }
  return next
}

/**
 * `vault` with a secret the desktop app moved from an older version's keychain-sealed vault (ADR
 * 0090), or `vault` itself when it keeps the one it has. Without `replaceUnchangedSince` (a first
 * move) it keeps any; with it (the older vault was written again after its move, recorded at that
 * time) it keeps only one saved after that time, by its `updatedAt`.
 */
export function withImportedSecret(
  vault: VaultFile,
  name: string,
  encryptedValue: string,
  replaceUnchangedSince?: number,
) {
  const existing = vault.secrets[name]
  const kept =
    existing !== undefined &&
    (replaceUnchangedSince === undefined || existing.updatedAt > replaceUnchangedSince)
  return kept ? vault : withSecret(vault, name, encryptedValue)
}

export function secretNotFound(name: string) {
  return new McpVaultError({
    reason: 'secret-not-found',
    secretName: name,
    message: `MCP secret ${JSON.stringify(name)} was not found.`,
  })
}
