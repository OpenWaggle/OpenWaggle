/**
 * The `memoryProvider` and `memoryVault` Settings (#622 decisions 5 and 24): which Memory provider
 * keeps notes, Comb unless the user picks the vault, and the Vault provider's folders. The vault
 * folder is a full path or null; every other folder is relative to the vault's root, written with
 * `/`, and never leaves it, so a value that would (`..`, a full path) is dropped, and the agent
 * folder falls back to `OpenWaggle`. The agent's folder and a project's must not be hidden (a
 * segment starting with `.`, `.obsidian` and `.trash` among them): the vault walk never reads one,
 * so the agent would write pages it cannot read back. A left-out folder may be hidden. Changing a
 * folder moves no page.
 */
import {
  DEFAULT_MEMORY_VAULT_AGENT_FOLDER,
  type MemoryProviderChoice,
  type MemoryVaultSettings,
} from '@shared/types/memory'
import type { Settings } from '@shared/types/settings'
import { platformPath } from '../../platform/platform-services'
import { SETTINGS_KEY_MEMORY_PROVIDER, SETTINGS_KEY_MEMORY_VAULT } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

const WINDOWS_DRIVE_PATTERN = /^[a-z]:/i

function isRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * `raw` as a folder inside the vault (`Journal/2026`), or null when it is not one: empty, a full
 * path, or a `..` that leaves the vault. A hidden name (`.private`, `..notes`) is kept.
 */
export function vaultRelativeFolder(raw: unknown) {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replaceAll('\\', '/')
  if (text.startsWith('/') || WINDOWS_DRIVE_PATTERN.test(text)) return null
  const segments = text
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0 || segments.includes('..')) return null
  return segments.join('/')
}

/**
 * `vaultRelativeFolder` for a folder the agent writes in (its own, a project's), also refusing a
 * hidden segment (`.obsidian`): the vault walk never reads one, so the agent's pages there could
 * not be read back.
 */
function vaultWritableFolder(raw: unknown) {
  const folder = vaultRelativeFolder(raw)
  if (folder === null || folder.split('/').some((segment) => segment.startsWith('.'))) return null
  return folder
}

function vaultFolder(raw: unknown) {
  return typeof raw === 'string' && raw.trim() !== '' && platformPath().isAbsolute(raw) ? raw : null
}

function propertyOf(raw: object, key: string) {
  const property: unknown = Object.hasOwn(raw, key) ? Reflect.get(raw, key) : undefined
  return property
}

function resolveMemoryVault(raw: unknown) {
  const value = isRecord(raw) ? raw : {}
  const excluded = propertyOf(value, 'excludedFolders')
  const projects = propertyOf(value, 'projects')
  const projectEntries = isRecord(projects)
    ? Object.entries(projects).flatMap(([projectPath, folder]) => {
        const relative = vaultWritableFolder(folder)
        return projectPath !== '' && relative !== null ? [[projectPath, relative] as const] : []
      })
    : []
  const vault: MemoryVaultSettings = {
    folder: vaultFolder(propertyOf(value, 'folder')),
    agentFolder:
      vaultWritableFolder(propertyOf(value, 'agentFolder')) ?? DEFAULT_MEMORY_VAULT_AGENT_FOLDER,
    excludedFolders: Array.isArray(excluded)
      ? [...new Set(excluded.flatMap((folder) => vaultRelativeFolder(folder) ?? []))]
      : [],
    projects: Object.fromEntries(projectEntries),
  }
  return vault
}

function resolveMemoryProvider(raw: unknown) {
  const choice: MemoryProviderChoice = raw === 'vault' ? 'vault' : 'comb'
  return choice
}

export function resolveStoredMemoryVaultSettings(storedSettings: {
  readonly [SETTINGS_KEY_MEMORY_PROVIDER]?: unknown
  readonly [SETTINGS_KEY_MEMORY_VAULT]?: unknown
}) {
  return {
    memoryProvider: resolveMemoryProvider(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_PROVIDER)
        ? storedSettings[SETTINGS_KEY_MEMORY_PROVIDER]
        : undefined,
    ),
    memoryVault: resolveMemoryVault(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_VAULT)
        ? storedSettings[SETTINGS_KEY_MEMORY_VAULT]
        : undefined,
    ),
  }
}

export function resolveNextMemoryVaultSettings(current: Settings, partial: Partial<Settings>) {
  return {
    memoryProvider:
      partial.memoryProvider === undefined
        ? current.memoryProvider
        : resolveMemoryProvider(partial.memoryProvider),
    memoryVault:
      partial.memoryVault === undefined
        ? current.memoryVault
        : resolveMemoryVault(partial.memoryVault),
  }
}

export function appendMemoryVaultSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.memoryProvider !== undefined,
    SETTINGS_KEY_MEMORY_PROVIDER,
    next.memoryProvider,
  )
  appendChangedSetting(
    writes,
    partial.memoryVault !== undefined,
    SETTINGS_KEY_MEMORY_VAULT,
    next.memoryVault,
  )
}
