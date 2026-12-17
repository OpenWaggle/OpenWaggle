/**
 * Local schemas for the pre-ADR-0051 files the migration reads. They are
 * deliberately lenient: the migration reads what it needs and ignores the rest.
 */
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { mcpConfigServerMaps } from '../mcp-config-server-maps'
import * as Effect from 'effect/Effect'
import { platformPath } from '../../../platform/platform-services'

const legacyServerStateSchema = Schema.Struct({
  instanceId: Schema.String,
  enabled: Schema.Boolean,
  trustedConfigHash: Schema.optionalKey(Schema.String),
})

const stringRecordSchema = Schema.Record(Schema.String, Schema.String)

const legacyStateFileSchema = Schema.Struct({
  globalState: Schema.optionalKey(Schema.String),
  projectStates: stringRecordSchema.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ({})))),
  sessionStates: stringRecordSchema.pipe(Schema.withDecodingDefaultType(Effect.sync(() => ({})))),
  projectServerStates: Schema.Record(Schema.String, stringRecordSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => ({}))),
  ),
  servers: Schema.Record(Schema.String, legacyServerStateSchema).pipe(
    Schema.withDecodingDefaultType(Effect.sync(() => ({}))),
  ),
})

export type LegacyStateFile = typeof legacyStateFileSchema.Type

export const EMPTY_LEGACY_STATE: LegacyStateFile = {
  projectStates: {},
  sessionStates: {},
  projectServerStates: {},
  servers: {},
}

/** Parse `~/.openwaggle/mcp/state.json`. Throws on invalid content. */
export function parseLegacyState(rawJson: string | undefined) {
  if (!rawJson?.trim()) return EMPTY_LEGACY_STATE
  const parsed: unknown = JSON.parse(rawJson)
  return decodeUnknownOrThrow(legacyStateFileSchema, parsed)
}

/** The project paths the old state names (project switches and per-project server switches). */
export function legacyStateProjects(state: LegacyStateFile) {
  return [...Object.keys(state.projectStates), ...Object.keys(state.projectServerStates)]
}

/**
 * The one spelling of a project path the migration uses everywhere: the old code keyed projects
 * by `path.resolve(projectPath)`, so the state it left is found under that spelling.
 */
export function normalizeLegacyProjectPath(projectPath: string) {
  return platformPath().resolve(projectPath.trim())
}

/** Server entries of an old OpenWaggle MCP file: `mcpServers`, else the `servers` alias. */
export function legacyServerMap(config: Record<string, unknown>) {
  const { mcpServers, servers } = mcpConfigServerMaps(config)
  return mcpServers ?? servers ?? {}
}
