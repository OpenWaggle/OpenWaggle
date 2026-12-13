import * as SqlClient from 'effect/sql/SqlClient'
import { Effect, Layer } from 'effect'
import {
  TerminalOwnershipJournal,
  type TerminalOwnershipJournalShape,
} from '../ports/terminal-ownership-journal'

interface RootRow {
  readonly owner_key: string
  readonly working_path: string
}

function sortedUnique(values: readonly string[]) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

/**
 * The terminal journal in the Host database (migration `terminal-ownership-journal`). Only one
 * Host owns the database at a time, so the rows of any other instance that never closed belong to
 * a Host that stopped without proving its shells stopped.
 */
export function makeSqliteTerminalOwnershipJournal(input: {
  readonly sql: SqlClient.SqlClient
  readonly hostInstanceId: () => string
  readonly processId: number
  readonly now?: () => number
}) {
  const { sql } = input
  const now = input.now ?? Date.now
  // The Host's instance id never changes, but where it comes from (the Session Host event
  // runtime) is released before the app runtime disposes this journal. The clean close the
  // terminal layer writes in that dispose must still name this instance, so keep the first read.
  let instanceId: string | null = null
  const hostInstanceId = () => (instanceId ??= input.hostInstanceId())
  const journal: TerminalOwnershipJournalShape = {
    record: (roots) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const instance = hostInstanceId()
          const at = now()
          yield* sql`INSERT INTO terminal_ownership (host_instance_id, kind, process_id, started_at, closed_at)
            VALUES (${instance}, ${'host'}, ${input.processId}, ${at}, NULL)
            ON CONFLICT(host_instance_id) DO NOTHING`
          // Closed rows of earlier instances tell nothing; without this, every Host start adds one.
          yield* sql`DELETE FROM terminal_ownership
            WHERE host_instance_id <> ${instance} AND closed_at IS NOT NULL`
          yield* sql`DELETE FROM terminal_roots WHERE host_instance_id = ${instance}`
          for (const root of roots) {
            yield* sql`INSERT INTO terminal_roots (host_instance_id, owner_key, terminal_id, working_path, root_pid, root_identity)
              VALUES (${instance}, ${root.ownerKey}, ${root.terminalId}, ${root.workingPath}, ${root.pid}, ${root.processIdentity})`
          }
          // No shell left means this instance's terminals closed cleanly so far.
          yield* roots.length === 0
            ? sql`UPDATE terminal_ownership SET closed_at = ${at} WHERE host_instance_id = ${instance}`
            : sql`UPDATE terminal_ownership SET closed_at = NULL WHERE host_instance_id = ${instance}`
        }),
      ),
    readInDoubt: () =>
      Effect.gen(function* () {
        const instance = hostInstanceId()
        const legacy = yield* sql<{ readonly count: number }>`SELECT COUNT(*) AS count
          FROM terminal_ownership
          WHERE kind = ${'legacy-desktop'} AND closed_at IS NULL`
        const roots = yield* sql<RootRow>`SELECT r.owner_key, r.working_path
          FROM terminal_roots r
          JOIN terminal_ownership o ON o.host_instance_id = r.host_instance_id
          WHERE o.host_instance_id <> ${instance} AND o.closed_at IS NULL`
        const isLegacy = (legacy[0]?.count ?? 0) > 0
        if (!isLegacy && roots.length === 0) return null
        return {
          ownerKeys: sortedUnique(roots.map((row) => row.owner_key)),
          workingPaths: sortedUnique(roots.map((row) => row.working_path)),
          legacy: isLegacy,
        }
      }),
    recover: () =>
      sql.withTransaction(
        Effect.gen(function* () {
          const instance = hostInstanceId()
          yield* sql`DELETE FROM terminal_roots WHERE host_instance_id <> ${instance}`
          yield* sql`UPDATE terminal_ownership SET closed_at = ${now()}
            WHERE host_instance_id <> ${instance} AND closed_at IS NULL`
        }),
      ),
  }
  return journal
}

export const SqliteTerminalOwnershipJournalLive = (hostInstanceId: () => string) =>
  Layer.effect(
    TerminalOwnershipJournal,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return makeSqliteTerminalOwnershipJournal({ sql, hostInstanceId, processId: process.pid })
    }),
  )
