import { decodeUnknownOrThrow, parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { projectSettingsFileSchema } from '@shared/schemas/validation'
import {
  type AgentAuthorizationScopeKey,
  authorizationScopeKeysMatch,
} from '@shared/types/agent-authorization-grants'
import { isEnoent, isNodeError } from '@shared/utils/node-error'
import { readFileText, writeFileAtomically } from '../adapters/platform-file-access'
import { createLogger } from '../logger'
import { platformPath, runPlatformEffect } from '../platform/platform-services'
import {
  type ParsedProjectSettingsFile,
  type ProjectPreferencesUpdate,
  parseProjectConfig,
  parseProjectDefaultModel,
  scopedAuthorizationGrant,
} from './project-config-parsing'
import { enqueueProjectConfigWrite } from './project-config-write-queue'
import { withFileSystem } from '../platform/platform-file-errors'

export type { ProjectPreferencesUpdate }

const JSON_INDENT_SPACES = 2
const OPENWAGGLE_CONFIG_DIR = '.openwaggle'
const PROJECT_SETTINGS_FILE_NAME = 'settings.json'
const EMPTY_SETTINGS_JSON = '{}\n'

const logger = createLogger('project-config')

function getConfigDirectoryPath(projectPath: string) {
  return platformPath().join(projectPath, OPENWAGGLE_CONFIG_DIR)
}

export function getProjectSettingsPath(projectPath: string) {
  return platformPath().join(getConfigDirectoryPath(projectPath), PROJECT_SETTINGS_FILE_NAME)
}

function parseSettingsJson(raw: string) {
  return raw.trim().length > 0 ? parseJsonUnknown(raw) : {}
}

async function readValidatedProjectSettings(
  filePath: string,
  options: {
    strict: boolean
    logLabel: string
  },
) {
  try {
    const raw = await readFileText(filePath)
    if (options.strict && raw.trim().length === 0) {
      throw new Error('Empty project settings file cannot be used for permission-sensitive reads.')
    }
    const parsedJson = parseSettingsJson(raw)
    const validated = safeDecodeUnknown(projectSettingsFileSchema, parsedJson)
    if (!validated.success) {
      const message = `Invalid project settings schema: ${validated.issues.join('; ')}`
      if (options.strict) {
        throw new Error(message)
      }
      logger.warn(`Failed to validate ${options.logLabel}`, { message })
      return null
    }
    return validated.data
  } catch (error) {
    if (isEnoent(error)) {
      if (options.strict) {
        const directoryPath = platformPath().dirname(filePath)
        try {
          await withFileSystem((fs) => fs.lstat(filePath))
          throw new Error('Project settings file exists but cannot be read.', { cause: error })
        } catch (fileError) {
          if (!isEnoent(fileError)) throw fileError
        }
        const directory = await withFileSystem((fs) => fs.lstat(directoryPath)).catch(
          (directoryError: unknown) => {
            if (isEnoent(directoryError)) return null
            throw directoryError
          },
        )
        if (directory?.type === 'SymbolicLink') {
          await withFileSystem((fs) => fs.stat(directoryPath))
        }
      }
      return null
    }
    if (options.strict) {
      throw error
    }
    logger.warn(`Failed to parse ${options.logLabel}`, {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

export async function loadProjectConfig(projectPath: string) {
  const settingsPath = getProjectSettingsPath(projectPath)

  const settings = await readValidatedProjectSettings(settingsPath, {
    strict: false,
    logLabel: '.openwaggle/settings.json',
  })

  return parseProjectConfig(settings, settingsPath)
}

/** Permission-sensitive callers must distinguish absence from an unreadable or invalid file. */
export async function loadProjectConfigStrict(projectPath: string) {
  const settingsPath = getProjectSettingsPath(projectPath)
  const settings = await readValidatedProjectSettings(settingsPath, {
    strict: true,
    logLabel: '.openwaggle/settings.json',
  })
  return parseProjectConfig(settings, settingsPath)
}

async function ensureSettingsFile(projectPath: string, configPath: string) {
  const configDir = getConfigDirectoryPath(projectPath)

  await withFileSystem((fs) => fs.makeDirectory(configDir, { recursive: true }))

  try {
    await withFileSystem((fs) => fs.stat(configPath))
  } catch (error) {
    if (!isEnoent(error)) {
      throw error
    }
    try {
      await withFileSystem((fs) =>
        fs.writeFileString(configPath, EMPTY_SETTINGS_JSON, { flag: 'wx' }),
      )
    } catch (writeError) {
      if (!isNodeError(writeError, 'EEXIST')) throw writeError
    }
  }

  return configPath
}

export async function ensureProjectSettingsFile(projectPath: string) {
  return ensureSettingsFile(projectPath, getProjectSettingsPath(projectPath))
}

/**
 * Removes the retired `preferences.model` (ADR 0074): a project's shared default is the top-level
 * `defaultModel`, and older builds turned this key into a personal value, so it is dropped unread.
 */
function stripRetiredPreferences(next: ParsedProjectSettingsFile) {
  if (next.preferences?.model === undefined) return next
  const { model: _legacyModel, ...rest } = next.preferences
  if (Object.keys(rest).length === 0) {
    const { preferences: _retired, ...withoutPreferences } = next
    return withoutPreferences
  }
  return { ...next, preferences: rest }
}

async function updateProjectSettingsFile(
  configPath: string,
  updater: (current: ParsedProjectSettingsFile) => ParsedProjectSettingsFile,
) {
  const current =
    (await readValidatedProjectSettings(configPath, {
      strict: true,
      logLabel: '.openwaggle/settings.json',
    })) ?? decodeUnknownOrThrow(projectSettingsFileSchema, {})

  const next = stripRetiredPreferences(
    decodeUnknownOrThrow(projectSettingsFileSchema, updater(current)),
  )

  const serialized = `${JSON.stringify(next, null, JSON_INDENT_SPACES)}\n`
  await runPlatformEffect(writeFileAtomically(configPath, serialized, {}))

  return next
}

export async function updateProjectConfig(
  projectPath: string,
  updater: (current: ParsedProjectSettingsFile) => ParsedProjectSettingsFile,
) {
  const configPath = getProjectSettingsPath(projectPath)
  const next = await enqueueProjectConfigWrite(configPath, async () => {
    await ensureSettingsFile(projectPath, configPath)
    return updateProjectSettingsFile(configPath, updater)
  })
  return parseProjectConfig(next, configPath)
}

/**
 * Reads project preferences, THROWING when the settings file exists but cannot be understood.
 *
 * `getProjectPreferences` is deliberately lenient: one bad field must not stop a project from
 * opening, so an invalid file is logged and treated as empty. That is wrong for the authorization
 * default, because "empty" falls through to the global default, which may be full access. A
 * project deliberately set to Ask for Approval would silently stop asking after a hand edit or a
 * partial write. A saved approval with a capability this build does not know is not one of those:
 * the schema reads it, and `parseProjectConfig` skips it.
 *
 * A missing file still resolves to `undefined`: absence genuinely means "inherit". Only an
 * unreadable or invalid file throws, so the caller can fail closed.
 */
export async function getProjectPreferencesStrict(projectPath: string) {
  return (await loadProjectConfigStrict(projectPath)).preferences
}

/**
 * Writes project preferences.
 *
 * `undefined` leaves a key untouched. An explicit `null` DELETES it, which is how a project override
 * is cleared so the project inherits the global default again. Without the null path a user who once
 * set a project default could never return that project to inheriting.
 */
export async function setProjectPreferences(
  projectPath: string,
  preferences: ProjectPreferencesUpdate,
) {
  await updateProjectConfig(projectPath, (current) => {
    const next: Record<string, unknown> = { ...current.preferences }
    for (const key of ['authorizationMode'] as const) {
      const value = preferences[key]
      if (value === undefined) continue
      if (value === null) {
        delete next[key]
        continue
      }
      next[key] = value
    }

    const { preferences: _previous, ...rest } = current
    return Object.keys(next).length > 0 ? { ...rest, preferences: next } : rest
  })
}

/**
 * Sets the project's shared default model (ADR 0074), the top-level `defaultModel`, or removes it
 * with `null`. The caller passes the project folder, whose file every reader of the project's
 * `providers` scope and `defaultModel` uses; the value is committed with the project.
 */
export async function setProjectDefaultModel(projectPath: string, model: string | null) {
  const defaultModel = model === null ? null : parseProjectDefaultModel(model)
  if (defaultModel === undefined) {
    throw new Error(`A shared default model must be a provider/model reference, not "${model}".`)
  }
  if (defaultModel === null) return clearProjectDefaultModel(projectPath)
  await updateProjectConfig(projectPath, (current) => {
    const { defaultModel: _previous, ...rest } = current
    return { ...rest, defaultModel }
  })
}

/**
 * Removes `defaultModel`, touching the file only when it has one: clearing what is not there must
 * neither create `.openwaggle/settings.json` in the repository nor rewrite it.
 */
async function clearProjectDefaultModel(projectPath: string) {
  const configPath = getProjectSettingsPath(projectPath)
  await enqueueProjectConfigWrite(configPath, async () => {
    const current = await readValidatedProjectSettings(configPath, {
      strict: true,
      logLabel: '.openwaggle/settings.json',
    })
    if (current?.defaultModel === undefined) return
    await updateProjectSettingsFile(configPath, ({ defaultModel: _previous, ...rest }) => rest)
  })
}

type StoredGrant = NonNullable<ParsedProjectSettingsFile['authorizationGrants']>[number]

/** Whether a stored grant is the one `key` names. A grant this build cannot read never is. */
function storedGrantMatches(grant: StoredGrant, key: AgentAuthorizationScopeKey) {
  const scoped = scopedAuthorizationGrant(grant)
  return scoped !== undefined && authorizationScopeKeysMatch(scoped, key)
}

/** Every persistent grant recorded for a project that this build can apply. */
export async function listProjectAuthorizationGrants(projectPath: string) {
  const config = await loadProjectConfigStrict(projectPath)
  return config.authorizationGrants ?? []
}

/** Records a persistent grant, replacing any existing grant for the same key. */
export async function grantProjectAuthorization(
  projectPath: string,
  key: AgentAuthorizationScopeKey,
  grantedAt = Date.now(),
) {
  await updateProjectConfig(projectPath, (current) => {
    const existing = current.authorizationGrants ?? []
    const withoutKey = existing.filter((grant) => !storedGrantMatches(grant, key))
    return {
      ...current,
      authorizationGrants: [
        ...withoutKey,
        {
          requester: key.requester,
          requesterId: key.requesterId,
          capability: key.capability,
          ...(key.resource === undefined ? {} : { resource: key.resource }),
          grantedAt,
        },
      ],
    }
  })
}

/**
 * Removes a persistent grant; true when the file held one for the key.
 *
 * Takes effect from the next request. A call already authorised and in flight cannot be un-made, so
 * revoking never reaches backwards.
 */
export async function revokeProjectAuthorization(
  projectPath: string,
  key: AgentAuthorizationScopeKey,
) {
  const outcome = { removed: false }
  await updateProjectConfig(projectPath, (current) => {
    const existing = current.authorizationGrants ?? []
    const remaining = existing.filter((grant) => !storedGrantMatches(grant, key))
    if (remaining.length === existing.length) return current
    outcome.removed = true

    const next = { ...current }
    if (remaining.length === 0) {
      delete next.authorizationGrants
      return next
    }
    return { ...next, authorizationGrants: remaining }
  })
  return outcome.removed
}
