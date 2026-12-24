import type { SchemaType } from '@shared/schema'
import type { projectSettingsFileSchema } from '@shared/schemas/validation'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import {
  isAgentAuthorizationCapability,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { JsonObject } from '@shared/types/json'
import { parseModelRef } from '@shared/types/llm'
import type { ProjectAction } from '@shared/types/project-actions'
import { createLogger } from '../logger'

const logger = createLogger('project-config')

export interface ProjectPreferences {
  readonly authorizationMode?: AgentAuthorizationMode
}

/** A preference write to the repo-local settings file, where `null` deletes the key and `undefined` leaves it alone. */
export interface ProjectPreferencesUpdate {
  readonly authorizationMode?: AgentAuthorizationMode | null
}

export interface ProjectConfig {
  readonly preferences?: ProjectPreferences
  readonly sessionHost?: {
    readonly multiAgentEnabled?: boolean
    readonly parentConcurrencyLimit?: number
  }
  /** The project's own provider restriction scope, outranking every app-side scope. */
  readonly providers?: Readonly<Record<string, boolean | readonly string[]>>
  /** The project's shared default model (ADR 0074), a valid `provider/model` reference. */
  readonly defaultModel?: string
  /** The file has a `defaultModel` that is not a valid reference, so no Session applies it. */
  readonly defaultModelInvalid?: true
  readonly authorizationGrants?: readonly ScopedAuthorizationGrant[]
  readonly pi?: JsonObject
  readonly actions?: readonly ProjectAction[]
  /** Raw shared source-control section, parsed entry by entry by its own module (ADR 0048). */
  readonly sourceControl?: JsonObject
}

export type ParsedProjectSettingsFile = SchemaType<typeof projectSettingsFileSchema>

type SettingsAuthorizationGrant = NonNullable<
  ParsedProjectSettingsFile['authorizationGrants']
>[number]

const EMPTY_CONFIG: ProjectConfig = {}

/**
 * A grant as the domain types it: a `resource` the file leaves out stays absent, and fields this
 * build does not know are dropped. Undefined for a capability this build does not know, such as
 * one a newer build saved: that grant grants nothing here, and the file keeps it.
 */
export function scopedAuthorizationGrant(grant: SettingsAuthorizationGrant) {
  const { requester, requesterId, capability, resource, grantedAt } = grant
  if (!isAgentAuthorizationCapability(capability)) return undefined
  const scoped: ScopedAuthorizationGrant = {
    requester,
    requesterId,
    capability,
    ...(resource === undefined ? {} : { resource }),
    grantedAt,
  }
  return scoped
}

/** Each file and skipped count already logged: a file is read on every request it decides. */
const loggedSkips = new Set<string>()

/**
 * The grants this build can apply; one it cannot read is skipped, and logged once per file and
 * count.
 */
function knownAuthorizationGrants(grants: readonly SettingsAuthorizationGrant[], file: string) {
  const known = grants.flatMap((grant) => {
    const scoped = scopedAuthorizationGrant(grant)
    return scoped ? [scoped] : []
  })
  const skipped = grants.length - known.length
  const logged = `${String(skipped)}:${file}`
  if (skipped > 0 && !loggedSkips.has(logged)) {
    loggedSkips.add(logged)
    logger.warn('Skipped saved approvals with a capability this build does not know', {
      file,
      skipped,
    })
  }
  return known
}

function parseSessionHostPolicy(policy: NonNullable<ParsedProjectSettingsFile['sessionHost']>) {
  const { multiAgentEnabled, parentConcurrencyLimit } = policy
  return {
    ...(multiAgentEnabled === undefined ? {} : { multiAgentEnabled }),
    ...(parentConcurrencyLimit === undefined ? {} : { parentConcurrencyLimit }),
  }
}

/** The retired `preferences.model` is not read: the writer drops it (ADR 0074). */
function parseProjectPreferences(settings: ParsedProjectSettingsFile | null) {
  const authorizationMode = settings?.preferences?.authorizationMode
  return authorizationMode ? { authorizationMode } : undefined
}

/** A `provider/model` reference, or undefined: an invalid value is logged and ignored. */
export function parseProjectDefaultModel(raw: unknown) {
  if (raw === undefined) return undefined
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (parseModelRef(trimmed) !== null && !/\s/u.test(trimmed)) return trimmed
  logger.warn('Ignoring an invalid defaultModel in .openwaggle/settings.json', {
    defaultModel: JSON.stringify(raw),
  })
  return undefined
}

/** `file` is where `settings` was read, for the log. */
export function parseProjectConfig(settings: ParsedProjectSettingsFile | null, file: string) {
  if (settings === null) return EMPTY_CONFIG
  const preferences = parseProjectPreferences(settings)
  const defaultModel = parseProjectDefaultModel(settings.defaultModel)
  const grants = knownAuthorizationGrants(settings.authorizationGrants ?? [], file)
  const actions = settings.actions ?? []
  const config: ProjectConfig = {
    ...(preferences ? { preferences } : {}),
    ...(settings.sessionHost ? { sessionHost: parseSessionHostPolicy(settings.sessionHost) } : {}),
    ...(settings.providers ? { providers: settings.providers } : {}),
    ...(defaultModel === undefined ? {} : { defaultModel }),
    ...(settings.defaultModel !== undefined && defaultModel === undefined
      ? { defaultModelInvalid: true }
      : {}),
    ...(grants.length > 0 ? { authorizationGrants: grants } : {}),
    ...(settings.pi ? { pi: settings.pi } : {}),
    ...(actions.length > 0 ? { actions } : {}),
    ...(settings.sourceControl ? { sourceControl: settings.sourceControl } : {}),
  }
  return Object.keys(config).length === 0 ? EMPTY_CONFIG : config
}
