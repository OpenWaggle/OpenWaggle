/**
 * How a legacy single-file database is judged (`session-host/legacy-database-file.ts`), in one
 * place for the Host's cutover and the boot shim, which judges it synchronously before the main
 * bundle and the platform services load (session-host-prelaunch.ts).
 *
 * `empty` is a 0-byte file with no WAL content beside it. It holds nothing: SQLite treats it as a
 * new database, and no current code writes one. Earlier versions left such files behind, and they
 * blocked `recovery restore-pre-cutover` and made a fresh install try to migrate them (#357). A
 * 0-byte file whose `-wal` holds frames is `present`, because the WAL can hold every page.
 */
import { statSync } from 'node:fs'

export type LegacyDatabaseFileState = 'absent' | 'empty' | 'present'

/** A database file's state from its size and, for an empty one, its `-wal` file's (null: none). */
export function legacyDatabaseFileStateFromSizes(size: number | null, walSize: number | null) {
  if (size === null) return 'absent' as const
  if (size > 0) return 'present' as const
  const state: LegacyDatabaseFileState =
    walSize === null || walSize === 0 ? ('empty' as const) : ('present' as const)
  return state
}

function sizeOfSync(filePath: string) {
  try {
    const metadata = statSync(filePath)
    return metadata.isFile() ? metadata.size : Number.POSITIVE_INFINITY
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}

/** The boot shim's judgement of a legacy store, the same as the Host's cutover makes. */
export function legacyDatabaseFileStateSync(databasePath: string) {
  const size = sizeOfSync(databasePath)
  const state: LegacyDatabaseFileState = legacyDatabaseFileStateFromSizes(
    size,
    size === 0 ? sizeOfSync(`${databasePath}-wal`) : null,
  )
  return state
}
