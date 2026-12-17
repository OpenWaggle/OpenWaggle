import { Schema } from '../schema'

/**
 * One Session Host secret an older version sealed with the system keychain, opened by the desktop
 * app and sent to the Host to seal with its own key (ADR 0090, `secrets:import-sealed`). `name` is
 * the service of a web search key, the name of an MCP secret, the store of the MCP sign-ins
 * (`value` is its decoded layer, as JSON) or the file identity of a profile credential.
 */
export const hostSecretImportItemSchema = Schema.Struct({
  kind: Schema.Literals(['web-search-key', 'mcp-secret', 'mcp-oauth-layer', 'profile-credential']),
  name: Schema.String.check(Schema.isNonEmpty()),
  value: Schema.String,
})

export type HostSecretImportItem = typeof hostSecretImportItemSchema.Type

export const hostSecretImportItemsSchema = Schema.Array(hostSecretImportItemSchema)

/** What the Host did with each item: saved it, or kept the one it already had, saved since. */
export const hostSecretImportResultSchema = Schema.Struct({
  kind: hostSecretImportItemSchema.fields.kind,
  name: Schema.String,
  outcome: Schema.Literals(['imported', 'kept']),
})

export type HostSecretImportResult = typeof hostSecretImportResultSchema.Type

export const hostSecretImportResultsSchema = Schema.Array(hostSecretImportResultSchema)
