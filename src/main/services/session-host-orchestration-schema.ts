import { ORCHESTRATION_UPDATE_KINDS } from '@shared/types/orchestration-update'

const KIND_VALUES = ORCHESTRATION_UPDATE_KINDS.map((kind) => `'${kind}'`).join(', ')

/**
 * Every update is its own row: nothing a Worker sends replaces an earlier one (migration 97
 * dropped the `(delegation_id, source_run_id, state)` key that did). `may_wake` is 0 for an update
 * that its parent reads at its next Run without being woken for it, such as a Run lost long ago.
 */
export function orchestrationUpdatesTableStatement(table: string) {
  return `
  CREATE TABLE ${table} (
    id TEXT PRIMARY KEY,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    worker_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    delegation_id TEXT NOT NULL REFERENCES delegation_contracts(id) ON DELETE CASCADE,
    source_run_id TEXT NOT NULL REFERENCES session_runs(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('ready_for_review', 'needs_attention')),
    summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'delivered')),
    delivered_run_id TEXT REFERENCES session_runs(id),
    delivered_item_id TEXT,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    trigger_caller_id TEXT,
    kind TEXT CHECK (kind IN (${KIND_VALUES})),
    submission_revision INTEGER,
    may_wake INTEGER NOT NULL DEFAULT 1 CHECK (may_wake IN (0, 1)),
    CHECK (
      (status = 'pending' AND delivered_run_id IS NULL AND delivered_item_id IS NULL AND delivered_at IS NULL)
      OR (status = 'delivered' AND delivered_run_id IS NOT NULL AND delivered_item_id IS NOT NULL AND delivered_at IS NOT NULL)
    )
  )
  `
}

/** The indexes of `session_orchestration_updates`, created again after migration 97's rebuild. */
export const ORCHESTRATION_UPDATE_INDEX_STATEMENTS = [
  `
  CREATE INDEX idx_session_orchestration_updates_pending
  ON session_orchestration_updates (parent_session_id, status, created_at, id)
  `,
  `
  CREATE INDEX idx_session_orchestration_updates_delegation
  ON session_orchestration_updates (delegation_id, created_at, id)
  `,
  ...(['delivered_run_id', 'source_run_id', 'worker_session_id'] as const).map(
    (column) =>
      `CREATE INDEX IF NOT EXISTS idx_fk_session_orchestration_updates_${column}
       ON session_orchestration_updates (${column})`,
  ),
]

export const SESSION_ORCHESTRATION_TARGET_SCHEMA_STATEMENTS = [
  orchestrationUpdatesTableStatement('session_orchestration_updates'),
  ...ORCHESTRATION_UPDATE_INDEX_STATEMENTS,
  `
  CREATE TABLE delegation_specification_updates (
    id TEXT PRIMARY KEY,
    delegation_id TEXT NOT NULL REFERENCES delegation_contracts(id) ON DELETE CASCADE,
    parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    worker_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    specification_revision INTEGER NOT NULL CHECK (specification_revision > 0),
    specification_json TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'delivered')),
    delivered_run_id TEXT REFERENCES session_runs(id),
    delivered_item_id TEXT,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    UNIQUE (delegation_id, specification_revision),
    CHECK (
      (status = 'pending' AND delivered_run_id IS NULL AND delivered_item_id IS NULL AND delivered_at IS NULL)
      OR (status = 'delivered' AND delivered_run_id IS NOT NULL AND delivered_item_id IS NOT NULL AND delivered_at IS NOT NULL)
    )
  )
  `,
  `
  CREATE INDEX idx_delegation_specification_updates_pending
  ON delegation_specification_updates (worker_session_id, status, created_at, id)
  `,
] as const
