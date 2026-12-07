import type { AppMigration } from './database-migrations'
import { TERMINAL_OWNERSHIP_MIGRATION_ID } from './session-host-schema-identity'

/**
 * The Session Host's terminal journal (ADR 0079): one ownership row per Host instance that started
 * a shell, and one root row per shell it has not proven stopped. A desktop app older than this
 * migration owned its own terminals; if it had not written its closure receipt when this runs, its
 * terminals are recorded once as in doubt, with no owners or paths, since it never recorded them.
 */
export const TERMINAL_OWNERSHIP_MIGRATION = {
  id: TERMINAL_OWNERSHIP_MIGRATION_ID,
  name: 'terminal-ownership-journal',
  statements: [
    `CREATE TABLE IF NOT EXISTS terminal_ownership (
      host_instance_id TEXT PRIMARY KEY NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('host', 'legacy-desktop')),
      process_id INTEGER,
      started_at INTEGER NOT NULL,
      closed_at INTEGER
    )`,
    `CREATE TABLE IF NOT EXISTS terminal_roots (
      host_instance_id TEXT NOT NULL
        REFERENCES terminal_ownership(host_instance_id) ON DELETE CASCADE,
      owner_key TEXT NOT NULL,
      terminal_id TEXT NOT NULL,
      working_path TEXT NOT NULL,
      root_pid INTEGER NOT NULL,
      root_identity TEXT,
      PRIMARY KEY (host_instance_id, owner_key, terminal_id)
    )`,
    `INSERT OR IGNORE INTO terminal_ownership (host_instance_id, kind, process_id, started_at, closed_at)
      SELECT 'legacy-desktop:' || gui_instance_id, 'legacy-desktop', NULL,
        CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL
      FROM desktop_native_owner WHERE state = 'active'`,
  ],
} satisfies AppMigration
