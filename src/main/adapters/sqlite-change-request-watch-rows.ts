import { Schema, safeDecodeUnknown } from '@shared/schema'
import {
  changeRequestWatchStarterSchema,
  changeRequestWatchUntilSchema,
} from '@shared/schemas/change-request-watch'
import type { ChangeRequestWatch } from '@shared/types/change-request-watch'
import { SessionControlRepositoryError } from '../errors'
import type { WatchTargetKind } from '../ports/change-request-watch-repository'
import { createLogger } from '../logger'
import { sqliteIntegerSchema } from './sqlite-row-schema'

/** How a watch's summary columns are read, alone or beside the link they belong to. */

const logger = createLogger('change-request-watch')

const nullableString = Schema.NullOr(Schema.String)
const nullableInteger = Schema.NullOr(sqliteIntegerSchema)

/** The summary columns, `watch_`-prefixed, as a LEFT JOIN of a link reads them (null: none). */
export const watchSummaryFields = {
  watch_until: nullableString,
  watch_started_by: nullableString,
  watch_started_at: nullableInteger,
  watch_checks_running: nullableInteger,
}

export interface WatchSummaryColumns {
  readonly watch_until: string | null
  readonly watch_started_by: string | null
  readonly watch_started_at: number | null
  readonly watch_checks_running: number | null
}

/** The SELECT list of the summary columns of the watch aliased `alias`. */
export function watchSummaryColumns(alias: string) {
  return [
    `${alias}.until_condition AS watch_until`,
    `${alias}.started_by AS watch_started_by`,
    `${alias}.started_at AS watch_started_at`,
    `${alias}.checks_running AS watch_checks_running`,
  ].join(', ')
}

/** The watch a row carries, null when it has none or (logged) one a later version wrote. */
export function watchSummaryOf(row: WatchSummaryColumns, context: { readonly key: string }) {
  if (row.watch_until === null || row.watch_started_at === null) return null
  const until = safeDecodeUnknown(changeRequestWatchUntilSchema, row.watch_until)
  const startedBy = safeDecodeUnknown(changeRequestWatchStarterSchema, row.watch_started_by)
  if (!until.success || !startedBy.success) {
    logger.warn('Skipped a change request watch that could not be read', {
      key: context.key,
      until: row.watch_until,
      startedBy: row.watch_started_by,
    })
    return null
  }
  const watch: ChangeRequestWatch = {
    until: until.data,
    startedBy: startedBy.data,
    startedAt: row.watch_started_at,
    checksRunning: row.watch_checks_running === 1,
  }
  return watch
}

/** A watch statement's failure, named by what it was doing. */
export function repositoryError(operation: string) {
  return (cause: unknown) => new SessionControlRepositoryError({ operation, cause })
}

/** The table and key column a watch of each kind is kept under. */
const WATCH_TABLES = {
  'change-request': { table: 'session_change_request_watches', keyColumn: 'request_key' },
  issue: { table: 'session_issue_watches', keyColumn: 'issue_key' },
} as const satisfies Record<WatchTargetKind, { readonly table: string; readonly keyColumn: string }>

export function watchTableOf(kind: WatchTargetKind) {
  return WATCH_TABLES[kind]
}
