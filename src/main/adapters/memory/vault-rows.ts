/**
 * The rows the Vault provider reads from its SQLite index, decoded. The main bundle keeps this
 * module and hands it to the Vault provider's file (memory-vault-module-file.ts), so the file
 * carries no copy of Effect's Schema.
 */
import { parseJsonUnknown, safeDecodeUnknown, Schema } from '@shared/schema'
import { noteRecordSchema } from '@shared/schemas/memory'

const pageRowSchema = Schema.Struct({
  path: Schema.String,
  modified_at: Schema.Number,
  created_at: Schema.Number,
  size: Schema.Number,
  kind: Schema.Literals(['page', 'never', 'skipped']),
  load: Schema.Literals(['always', 'on-demand']),
  body: Schema.String,
  agent_json: Schema.NullOr(Schema.String),
  agent_retired: Schema.Number,
})
const hitRowSchema = Schema.Struct({
  id: Schema.Number,
  path: Schema.String,
  text: Schema.String,
  rank: Schema.Number,
})
const pendingRowSchema = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  text: Schema.String,
})
const vectorRowSchema = Schema.Struct({
  id: Schema.Number,
  path: Schema.String,
  vector: Schema.Uint8Array,
})
const textRowSchema = Schema.Struct({ text: Schema.String })

export type VaultPageRow = typeof pageRowSchema.Type

function decodedRows<A>(schema: Schema.Codec<A>, rows: readonly unknown[]) {
  return rows.flatMap((value) => {
    const decoded = safeDecodeUnknown(schema, value)
    return decoded.success ? [decoded.data] : []
  })
}

/** A row of `pages`; null when it is not one. */
export function decodePageRow(value: unknown) {
  const decoded = safeDecodeUnknown(pageRowSchema, value)
  return decoded.success ? decoded.data : null
}

/** The note a page row's header JSON records; null when it holds none. */
export function decodeAgentNote(json: string) {
  const decoded = safeDecodeUnknown(noteRecordSchema, parsedJson(json))
  return decoded.success ? decoded.data : null
}

function parsedJson(text: string) {
  try {
    return parseJsonUnknown(text)
  } catch {
    return null
  }
}

/** Word search's passage rows. */
export function decodeHitRows(rows: readonly unknown[]) {
  return decodedRows(hitRowSchema, rows)
}

/** Passages still waiting for their meaning vector. */
export function decodePendingRows(rows: readonly unknown[]) {
  return decodedRows(pendingRowSchema, rows)
}

/** Passages with their meaning vector. */
export function decodeVectorRows(rows: readonly unknown[]) {
  return decodedRows(vectorRowSchema, rows)
}

/** A passage's text. */
export function decodeTextRows(rows: readonly unknown[]) {
  return decodedRows(textRowSchema, rows)
}
