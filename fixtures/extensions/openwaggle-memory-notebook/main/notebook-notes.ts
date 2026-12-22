import type {
  MemoryNoteExpiryFilter,
  MemoryProviderReadNote,
  MemoryProviderScope,
  MemoryProviderWriteNote,
} from '@openwaggle/extension-sdk'

/** One row of the `notes` table. */
export interface NoteRow {
  readonly scope_key: string
  readonly id: string
  readonly text: string
  readonly details: string | null
  readonly load: string
  readonly expires_at: number | null
  readonly source_session_id: string | null
  readonly imported_from: string | null
  readonly created_at: number
  readonly updated_at: number
  readonly generated_by: string
  readonly confirmed_by_user_at: number | null
}

export const NOTE_COLUMNS =
  'scope_key, id, text, details, load, expires_at, source_session_id, imported_from, created_at, updated_at, generated_by, confirmed_by_user_at'

const PERSONAL_SCOPE_KEY = 'personal'
const PROJECT_SCOPE_PREFIX = 'project:'

/** `personal`, or `project:<path>`: one key per scope, so scopes never see each other's notes. */
export function scopeKeyOf(scope: MemoryProviderScope) {
  return scope.kind === 'personal'
    ? PERSONAL_SCOPE_KEY
    : `${PROJECT_SCOPE_PREFIX}${scope.projectPath}`
}

export function scopeOfKey(scopeKey: string) {
  const scope: MemoryProviderScope = scopeKey.startsWith(PROJECT_SCOPE_PREFIX)
    ? { kind: 'project', projectPath: scopeKey.slice(PROJECT_SCOPE_PREFIX.length) }
    : { kind: 'personal' }
  return scope
}

/** The note a row holds, leaving out what the row does not have. */
export function noteOfRow(row: NoteRow) {
  const note: MemoryProviderReadNote = {
    id: row.id,
    text: row.text,
    ...(row.details === null ? {} : { details: row.details }),
    load: row.load === 'always' ? 'always' : 'on-demand',
    ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
    ...(row.source_session_id === null ? {} : { sourceSessionId: row.source_session_id }),
    ...(row.imported_from === null ? {} : { importedFrom: row.imported_from }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    generatedBy: row.generated_by === 'user' ? 'user' : 'agent',
    ...(row.confirmed_by_user_at === null ? {} : { confirmedByUserAt: row.confirmed_by_user_at }),
  }
  return note
}

/** The bound values of an upsert, in `NOTE_COLUMNS` order. */
export function rowValuesOf(scope: MemoryProviderScope, note: MemoryProviderWriteNote) {
  return [
    scopeKeyOf(scope),
    note.id,
    note.text,
    note.details ?? null,
    note.load,
    note.expiresAt ?? null,
    note.sourceSessionId ?? null,
    note.importedFrom ?? null,
    note.createdAt,
    note.updatedAt,
    note.generatedBy,
    note.confirmedByUserAt ?? null,
  ]
}

/** The SQL condition and values for an expiry filter (`current` when left out). */
export function expiryCondition(expiry: MemoryNoteExpiryFilter | undefined, now: number) {
  if (expiry === 'all') return { sql: '1 = 1', params: [] }
  if (expiry === 'expired')
    return { sql: 'expires_at IS NOT NULL AND expires_at <= ?', params: [now] }
  return { sql: '(expires_at IS NULL OR expires_at > ?)', params: [now] }
}

/** `?, ?, ?` for a list of values. */
export function placeholders(count: number) {
  return Array.from({ length: count }, () => '?').join(', ')
}
