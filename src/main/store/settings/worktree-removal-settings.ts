/**
 * The global `automaticWorktreeRemoval` Setting (ADR 0060): off by default. A present value that
 * does not decode is rejected by persisted-settings validation rather than read as off.
 */
import { Schema } from '@shared/schema'
import { settingsWireFields } from '@shared/schemas/settings-fields'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { Option } from 'effect'
import {
  DEFAULT_AUTOMATIC_WORKTREE_REMOVAL,
  isAutomaticWorktreeRemovalDays,
} from '@shared/types/worktree-inventory'
import {
  SETTINGS_KEY_AUTOMATIC_WORKTREE_REMOVAL,
  SETTINGS_KEY_FAST_WORKTREE_CHECKOUT,
  SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN,
  SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS,
  SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE,
  SETTINGS_KEY_WORKTREE_BRANCH_PREFIX,
  SETTINGS_KEY_WORKTREES_DIRECTORY,
} from './keys'
import { resolveFastWorktreeCheckout, resolveNewWorktreesStartFromOrigin } from './sanitizers'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

const decodeBranchNamingMode = Schema.decodeUnknownOption(
  settingsWireFields.worktreeBranchNamingMode,
)
const decodeBranchPrefix = Schema.decodeUnknownOption(settingsWireFields.worktreeBranchPrefix)
const decodeBranchInstructions = Schema.decodeUnknownOption(
  settingsWireFields.worktreeBranchCustomInstructions,
)
const decodeWorktreesDirectory = Schema.decodeUnknownOption(settingsWireFields.worktreesDirectory)

function resolveWorktreeBranchNamingMode(raw: unknown) {
  return Option.getOrElse(
    decodeBranchNamingMode(raw),
    () => DEFAULT_SETTINGS.worktreeBranchNamingMode,
  )
}

function resolveWorktreeBranchPrefix(raw: unknown) {
  return Option.getOrElse(
    decodeBranchPrefix(raw),
    () => DEFAULT_SETTINGS.worktreeBranchPrefix,
  ).trim()
}

function resolveWorktreeBranchCustomInstructions(raw: unknown) {
  return Option.getOrElse(
    decodeBranchInstructions(raw),
    () => DEFAULT_SETTINGS.worktreeBranchCustomInstructions,
  ).trim()
}

function resolveWorktreesDirectory(raw: unknown) {
  const value = Option.getOrElse(
    decodeWorktreesDirectory(raw),
    () => DEFAULT_SETTINGS.worktreesDirectory,
  )
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function resolveAutomaticWorktreeRemoval(raw: unknown) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_AUTOMATIC_WORKTREE_REMOVAL
  }
  const enabled = 'enabled' in raw ? raw.enabled : undefined
  const archivedDays = 'archivedDays' in raw ? raw.archivedDays : undefined
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_AUTOMATIC_WORKTREE_REMOVAL.enabled,
    archivedDays: isAutomaticWorktreeRemovalDays(archivedDays)
      ? archivedDays
      : DEFAULT_AUTOMATIC_WORKTREE_REMOVAL.archivedDays,
  }
}

export function resolveStoredWorktreeRemovalSettings(
  storedSettings: Readonly<Record<string, unknown>>,
) {
  return {
    automaticWorktreeRemoval: resolveAutomaticWorktreeRemoval(
      storedSettings[SETTINGS_KEY_AUTOMATIC_WORKTREE_REMOVAL],
    ),
    newWorktreesStartFromOrigin: resolveNewWorktreesStartFromOrigin(
      storedSettings[SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN],
    ),
    fastWorktreeCheckout: resolveFastWorktreeCheckout(
      storedSettings[SETTINGS_KEY_FAST_WORKTREE_CHECKOUT],
    ),
    worktreeBranchNamingMode: resolveWorktreeBranchNamingMode(
      storedSettings[SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE],
    ),
    worktreeBranchPrefix: resolveWorktreeBranchPrefix(
      storedSettings[SETTINGS_KEY_WORKTREE_BRANCH_PREFIX],
    ),
    worktreeBranchCustomInstructions: resolveWorktreeBranchCustomInstructions(
      storedSettings[SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS],
    ),
    worktreesDirectory: resolveWorktreesDirectory(storedSettings[SETTINGS_KEY_WORKTREES_DIRECTORY]),
  }
}

export function resolveNextWorktreeRemovalSettings(current: Settings, partial: Partial<Settings>) {
  return {
    automaticWorktreeRemoval:
      partial.automaticWorktreeRemoval === undefined
        ? current.automaticWorktreeRemoval
        : resolveAutomaticWorktreeRemoval(partial.automaticWorktreeRemoval),
    newWorktreesStartFromOrigin:
      partial.newWorktreesStartFromOrigin === undefined
        ? current.newWorktreesStartFromOrigin
        : resolveNewWorktreesStartFromOrigin(partial.newWorktreesStartFromOrigin),
    fastWorktreeCheckout:
      partial.fastWorktreeCheckout === undefined
        ? current.fastWorktreeCheckout
        : resolveFastWorktreeCheckout(partial.fastWorktreeCheckout),
    worktreeBranchNamingMode:
      partial.worktreeBranchNamingMode === undefined
        ? current.worktreeBranchNamingMode
        : resolveWorktreeBranchNamingMode(partial.worktreeBranchNamingMode),
    worktreeBranchPrefix:
      partial.worktreeBranchPrefix === undefined
        ? current.worktreeBranchPrefix
        : resolveWorktreeBranchPrefix(partial.worktreeBranchPrefix),
    worktreeBranchCustomInstructions:
      partial.worktreeBranchCustomInstructions === undefined
        ? current.worktreeBranchCustomInstructions
        : resolveWorktreeBranchCustomInstructions(partial.worktreeBranchCustomInstructions),
    worktreesDirectory:
      partial.worktreesDirectory === undefined
        ? current.worktreesDirectory
        : resolveWorktreesDirectory(partial.worktreesDirectory),
  }
}

export function appendWorktreeRemovalSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.automaticWorktreeRemoval !== undefined,
    SETTINGS_KEY_AUTOMATIC_WORKTREE_REMOVAL,
    next.automaticWorktreeRemoval,
  )
  appendChangedSetting(
    writes,
    partial.newWorktreesStartFromOrigin !== undefined,
    SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN,
    next.newWorktreesStartFromOrigin,
  )
  appendChangedSetting(
    writes,
    partial.fastWorktreeCheckout !== undefined,
    SETTINGS_KEY_FAST_WORKTREE_CHECKOUT,
    next.fastWorktreeCheckout,
  )
  appendChangedSetting(
    writes,
    partial.worktreeBranchNamingMode !== undefined,
    SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE,
    next.worktreeBranchNamingMode,
  )
  appendChangedSetting(
    writes,
    partial.worktreeBranchPrefix !== undefined,
    SETTINGS_KEY_WORKTREE_BRANCH_PREFIX,
    next.worktreeBranchPrefix,
  )
  appendChangedSetting(
    writes,
    partial.worktreeBranchCustomInstructions !== undefined,
    SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS,
    next.worktreeBranchCustomInstructions,
  )
  appendChangedSetting(
    writes,
    partial.worktreesDirectory !== undefined,
    SETTINGS_KEY_WORKTREES_DIRECTORY,
    next.worktreesDirectory,
  )
}
