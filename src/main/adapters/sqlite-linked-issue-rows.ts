import { parseJsonUnknown, Schema, type SchemaType, safeDecodeUnknown } from '@shared/schema'
import { changeRequestWatchStarterSchema } from '@shared/schemas/change-request-watch'
import { linkedIssueSnapshotSchema, linkedIssueSourceSchema } from '@shared/schemas/linked-issue'
import { SessionId } from '@shared/types/brand'
import type { IssueWatch } from '@shared/types/change-request-watch'
import type { IssueLinkedSession } from '@shared/types/issue-page'
import type { LinkedIssue, LinkedIssueSnapshot } from '@shared/types/linked-issue'
import type { LinkedIssueSnapshotPatch } from '../ports/linked-issue-repository'
import { sqliteIntegerSchema } from './sqlite-row-schema'

const READ_AT_REWRITE_MS = 5 * 60_000

export const issueLinkRowSchema = Schema.Struct({
  session_id: Schema.String,
  issue_key: Schema.String,
  tracker: Schema.NullOr(Schema.String),
  host: Schema.NullOr(Schema.String),
  owner: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(Schema.String),
  number: Schema.NullOr(sqliteIntegerSchema),
  url: Schema.String,
  source: Schema.String,
  linked_at: sqliteIntegerSchema,
  dismissed_at: Schema.NullOr(sqliteIntegerSchema),
  snapshot_json: Schema.NullOr(Schema.String),
  /** The link's watch, from a LEFT JOIN of `session_issue_watches` as `watch` (null: none). */
  watch_started_by: Schema.NullOr(Schema.String),
  watch_started_at: Schema.NullOr(sqliteIntegerSchema),
  watch_last_read_at: Schema.NullOr(sqliteIntegerSchema),
})

export const linkingSessionRowSchema = Schema.Struct({
  issue_key: Schema.String,
  session_id: Schema.String,
  title: Schema.String,
  project_path: Schema.NullOr(Schema.String),
  archived: sqliteIntegerSchema,
})

export type IssueLinkRow = SchemaType<typeof issueLinkRowSchema>
export type LinkingSessionRow = SchemaType<typeof linkingSessionRowSchema>

export function storedSnapshot(row: Pick<IssueLinkRow, 'snapshot_json'>) {
  if (row.snapshot_json === null) return { ok: true as const, snapshot: null }
  let parsed: unknown
  try {
    parsed = parseJsonUnknown(row.snapshot_json)
  } catch {
    return { ok: false as const, snapshot: null }
  }
  const decoded = safeDecodeUnknown(linkedIssueSnapshotSchema, parsed)
  return decoded.success
    ? { ok: true as const, snapshot: decoded.data }
    : { ok: false as const, snapshot: null }
}

function mergeField<T>(patchValue: T | undefined, currentValue: T | null) {
  return patchValue !== undefined ? patchValue : currentValue
}

export function patchedSnapshot(
  current: LinkedIssueSnapshot | null,
  patch: LinkedIssueSnapshotPatch | undefined,
  now: number,
) {
  if (patch === undefined) return current
  const merged: LinkedIssueSnapshot = {
    title: mergeField(patch.title, current?.title ?? null),
    state: mergeField(patch.state, current?.state ?? null),
    stateReason: mergeField(patch.stateReason, current?.stateReason ?? null),
    labels: patch.labels !== undefined ? patch.labels : (current?.labels ?? []),
    commentCount: mergeField(patch.commentCount, current?.commentCount ?? null),
    updatedAt: mergeField(patch.updatedAt, current?.updatedAt ?? null),
    readAt: now,
  }
  return merged
}

export function snapshotContent(snapshot: LinkedIssueSnapshot | null) {
  if (snapshot === null) return null
  const { readAt: _readAt, ...rest } = snapshot
  return JSON.stringify(rest)
}

export function snapshotNeedsWrite(
  current: LinkedIssueSnapshot | null,
  snapshot: LinkedIssueSnapshot | null,
) {
  if (snapshotContent(snapshot) !== snapshotContent(current)) return true
  if (snapshot === null || current === null) return false
  return snapshot.readAt - current.readAt >= READ_AT_REWRITE_MS
}

function watchOf(row: IssueLinkRow) {
  if (row.watch_started_at === null) return null
  const startedBy = safeDecodeUnknown(changeRequestWatchStarterSchema, row.watch_started_by)
  if (!startedBy.success) return null
  const watch: IssueWatch = {
    startedBy: startedBy.data,
    startedAt: row.watch_started_at,
    lastReadAt: row.watch_last_read_at,
  }
  return watch
}

export function linkOf(row: IssueLinkRow) {
  const source = safeDecodeUnknown(linkedIssueSourceSchema, row.source)
  if (!source.success) return null
  const snapshot = storedSnapshot(row)
  const link: LinkedIssue = {
    sessionId: SessionId(row.session_id),
    key: row.issue_key,
    identity: {
      tracker: row.tracker,
      host: row.host,
      owner: row.owner,
      repository: row.repository,
      number: row.number,
      url: row.url,
    },
    source: source.data,
    linkedAt: row.linked_at,
    snapshot: snapshot.ok ? snapshot.snapshot : null,
    watch: watchOf(row),
  }
  return link
}

export function linksOf(rows: readonly IssueLinkRow[]) {
  return rows.flatMap((row) => {
    const link = linkOf(row)
    return link === null ? [] : [link]
  })
}

export function groupLinkingSessions(rows: readonly LinkingSessionRow[]) {
  const byKey: Record<string, IssueLinkedSession[]> = {}
  for (const row of rows) {
    const listForKey = byKey[row.issue_key] ?? []
    listForKey.push({
      sessionId: SessionId(row.session_id),
      title: row.title,
      projectPath: row.project_path,
      archived: row.archived === 1,
    })
    byKey[row.issue_key] = listForKey
  }
  return byKey
}
