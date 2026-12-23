import { Schema, parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import {
  linkedChangeRequestIdentitySchema,
  linkedChangeRequestSnapshotSchema,
  linkedChangeRequestSourceSchema,
} from '@shared/schemas/linked-change-request'
import { SessionId } from '@shared/types/brand'
import type {
  LinkedChangeRequest,
  LinkedChangeRequestSnapshot,
} from '@shared/types/linked-change-request'
import { createLogger } from '../logger'
import type { LinkedChangeRequestSnapshotPatch } from '../ports/linked-change-request-repository'
import {
  watchSummaryColumns,
  watchSummaryFields,
  watchSummaryOf,
} from './sqlite-change-request-watch-rows'
import { sqliteIntegerSchema } from './sqlite-row-schema'

/** How a `session_change_request_links` row is read and its snapshot written. */

const logger = createLogger('linked-change-requests')

const nullableString = Schema.NullOr(Schema.String)

export const linkRowSchema = Schema.Struct({
  session_id: Schema.String,
  request_key: Schema.String,
  provider: nullableString,
  host: nullableString,
  owner: nullableString,
  repository: nullableString,
  number: Schema.NullOr(sqliteIntegerSchema),
  url: Schema.String,
  source: Schema.String,
  linked_at: sqliteIntegerSchema,
  dismissed_at: Schema.NullOr(sqliteIntegerSchema),
  snapshot_json: nullableString,
  ...watchSummaryFields,
})
type LinkRow = typeof linkRowSchema.Type

export const LINK_COLUMNS = [
  'session_id',
  'request_key',
  'provider',
  'host',
  'owner',
  'repository',
  'number',
  'url',
  'source',
  'linked_at',
  'dismissed_at',
  'snapshot_json',
] as const

export const TABLE = 'session_change_request_links'

/**
 * The link columns of `link` and the summary of its watch, for a read FROM `linkWithWatch`: every
 * link the Host returns carries its watch (glossary: Change request watch).
 */
export const LINK_WITH_WATCH_COLUMNS = [
  ...LINK_COLUMNS.map((column) => `link.${column}`),
  watchSummaryColumns('watch'),
].join(', ')

export const LINK_WITH_WATCH = `session_change_request_links AS link
  LEFT JOIN session_change_request_watches AS watch
    ON watch.session_id = link.session_id AND watch.request_key = link.request_key`

export function storedSnapshot(row: LinkRow) {
  if (row.snapshot_json === null) return { ok: true as const, snapshot: null }
  let parsed: unknown
  try {
    parsed = parseJsonUnknown(row.snapshot_json)
  } catch {
    return { ok: false as const, issues: ['snapshot_json is not JSON'] }
  }
  const decoded = safeDecodeUnknown(linkedChangeRequestSnapshotSchema, parsed)
  return decoded.success
    ? { ok: true as const, snapshot: decoded.data }
    : { ok: false as const, issues: decoded.issues }
}

/** A stored row as a link, or null (logged) when a later version wrote a value this one cannot read. */
export function linkOf(row: LinkRow) {
  const identity = safeDecodeUnknown(linkedChangeRequestIdentitySchema, {
    provider: row.provider,
    host: row.host,
    owner: row.owner,
    repository: row.repository,
    number: row.number,
    url: row.url,
  })
  const source = safeDecodeUnknown(linkedChangeRequestSourceSchema, row.source)
  const snapshot = storedSnapshot(row)
  if (!identity.success || !source.success || !snapshot.ok) {
    logger.warn('Skipped a linked change request that could not be read', {
      sessionId: row.session_id,
      key: row.request_key,
      identityIssues: identity.success ? [] : identity.issues,
      sourceIssues: source.success ? [] : source.issues,
      snapshotIssues: snapshot.ok ? [] : snapshot.issues,
    })
    return null
  }
  const link: LinkedChangeRequest = {
    sessionId: SessionId(row.session_id),
    key: row.request_key,
    identity: identity.data,
    source: source.data,
    linkedAt: row.linked_at,
    snapshot: snapshot.snapshot,
    watch: watchSummaryOf(row, { key: row.request_key }),
  }
  return link
}

export function linksOf(rows: readonly LinkRow[]) {
  return rows.flatMap((row) => {
    const link = linkOf(row)
    return link ? [link] : []
  })
}

/**
 * The snapshot after a source told what it knows, read at `now`; null when it knows nothing and
 * there is none. The fields it did not tell keep what an earlier read found.
 */
export function patchedSnapshot(
  current: LinkedChangeRequestSnapshot | null,
  patch: LinkedChangeRequestSnapshotPatch | undefined,
  now: number,
) {
  if (!patch || Object.keys(patch).length === 0) return current
  const base: LinkedChangeRequestSnapshot = current ?? {
    title: null,
    state: null,
    headRef: null,
    baseRef: null,
    checks: null,
    reviewDecision: null,
    unresolvedCommentCount: null,
    updatedAt: null,
    readAt: now,
  }
  const next: LinkedChangeRequestSnapshot = {
    ...base,
    ...(patch.title === undefined ? {} : { title: patch.title }),
    ...(patch.state === undefined ? {} : { state: patch.state }),
    ...(patch.headRef === undefined ? {} : { headRef: patch.headRef }),
    ...(patch.baseRef === undefined ? {} : { baseRef: patch.baseRef }),
    readAt: now,
  }
  return next
}

/** What a snapshot says about the request, without when it was read. */
export function snapshotContent(snapshot: LinkedChangeRequestSnapshot | null) {
  return snapshot === null ? null : JSON.stringify({ ...snapshot, readAt: null })
}

export function snapshotJson(snapshot: LinkedChangeRequestSnapshot | null) {
  return snapshot === null ? null : JSON.stringify(snapshot)
}
