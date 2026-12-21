import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { SESSION_NODE_CONTENT_HASH_GUARD_TRIGGER } from './session-node-content-hash-schema'

export {
  CURRENT_SESSION_RESOURCE_SCHEMA_STATEMENTS,
  SESSION_RESOURCE_BACKFILL_SCHEMA_STATEMENT,
  SESSION_RESOURCE_CLEANUP_QUEUE_SCHEMA_STATEMENT,
} from './database-session-resource-schema'

const DEFAULT_EXTENSION_BUILD_STATUS = OPENWAGGLE_EXTENSION.BUILD_RUN_STATUS.NOT_RUN

/**
 * `extension_lifecycle_state.reload_status` values. ADR 0095 removed the Reload step; the column
 * now only says whether the files at `content_hash` failed to load (`failed`). Rows written
 * before it may also hold `succeeded`, which reads as no failure.
 */
export const EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN = {
  NOT_RELOADED: 'not-reloaded',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
} as const

const SESSION_TABLE_STATEMENT = `
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    pi_session_id TEXT NOT NULL UNIQUE,
    pi_session_file TEXT,
    project_path TEXT,
    title TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    waggle_config_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_active_node_id TEXT,
    last_active_branch_id TEXT
  )
  `

export const CURRENT_SESSION_SCHEMA_STATEMENTS = [
  SESSION_TABLE_STATEMENT,
  `
  CREATE INDEX IF NOT EXISTS idx_sessions_updated_at
  ON sessions (updated_at DESC)
  `,
  `
  CREATE TABLE IF NOT EXISTS session_nodes (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES session_nodes(id) ON DELETE CASCADE,
    pi_entry_type TEXT NOT NULL,
    kind TEXT NOT NULL,
    role TEXT,
    timestamp_ms INTEGER NOT NULL,
    content_json TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    branch_hint_id TEXT,
    path_depth INTEGER NOT NULL,
    created_order INTEGER NOT NULL,
    content_hash TEXT
  )
  `,
  SESSION_NODE_CONTENT_HASH_GUARD_TRIGGER,
  `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_session_nodes_session_created_order_unique
  ON session_nodes (session_id, created_order)
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_session_nodes_active_branch_created_order
  ON session_nodes (session_id, branch_hint_id, created_order)
  `,
  `
  CREATE TABLE IF NOT EXISTS session_branches (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    source_node_id TEXT REFERENCES session_nodes(id),
    head_node_id TEXT REFERENCES session_nodes(id),
    name TEXT NOT NULL,
    is_main INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    archived_at INTEGER
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_session_branches_session_updated_at
  ON session_branches (session_id, updated_at DESC)
  `,
  `
  CREATE TABLE IF NOT EXISTS session_branch_state (
    branch_id TEXT PRIMARY KEY REFERENCES session_branches(id) ON DELETE CASCADE,
    future_mode TEXT NOT NULL,
    waggle_preset_id TEXT,
    waggle_config_json TEXT,
    last_active_at INTEGER NOT NULL,
    ui_state_json TEXT NOT NULL
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS session_tree_ui_state (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    expanded_node_ids_json TEXT NOT NULL,
    branches_sidebar_collapsed INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    expanded_node_ids_touched INTEGER NOT NULL DEFAULT 0
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS session_active_runs (
    run_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    branch_id TEXT NOT NULL REFERENCES session_branches(id) ON DELETE CASCADE,
    run_mode TEXT NOT NULL,
    status TEXT NOT NULL,
    runtime_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_session_active_runs_status_session
  ON session_active_runs (status, session_id)
  `,
] as const

export const EXTENSION_LIFECYCLE_SCHEMA_V1_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS extension_lifecycle_state (
    extension_id TEXT NOT NULL,
    scope_kind TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    trusted INTEGER NOT NULL DEFAULT 0,
    granted_capabilities_json TEXT NOT NULL,
    content_hash TEXT,
    sdk_range TEXT,
    sdk_compatible INTEGER NOT NULL DEFAULT 0,
    diagnostics_json TEXT NOT NULL,
    installed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (extension_id, scope_kind, scope_id)
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_extension_lifecycle_scope
  ON extension_lifecycle_state (scope_kind, scope_id)
  `,
] as const

export const EXTENSION_LIFECYCLE_PACKAGE_VERSION_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN package_version TEXT
  `,
] as const

export const EXTENSION_LIFECYCLE_BUILD_APPROVAL_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN approved_build_plan_hash TEXT
  `,
] as const

export const EXTENSION_LIFECYCLE_BUILD_RUN_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN build_status TEXT NOT NULL DEFAULT '${DEFAULT_EXTENSION_BUILD_STATUS}'
  `,
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN build_log TEXT
  `,
] as const

export const EXTENSION_LIFECYCLE_RELOAD_STATE_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN reload_status TEXT NOT NULL DEFAULT '${EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.NOT_RELOADED}'
  `,
  `
  ALTER TABLE extension_lifecycle_state
  ADD COLUMN last_reloaded_at INTEGER
  `,
] as const

/**
 * Adds the session authorization-mode override.
 *
 * Nullable on purpose: `NULL` means the session holds no override and inherits its project
 * default, then the global default. It never means `yolo`. Added as a new column rather than by
 * rebuilding `sessions`, because `sessions` is the parent of cascading foreign keys and a rebuild
 * under `PRAGMA foreign_keys = ON` would delete every node and pinned row with it.
 */
export const SESSION_AUTHORIZATION_MODE_OVERRIDE_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE sessions
  ADD COLUMN authorization_mode_override TEXT
    CHECK (authorization_mode_override IN ('yolo', 'ask-for-approval'))
  `,
] as const

/** Pending Setup action dispatches, scoped to one Session worktree generation. */
export const SESSION_WORKTREE_SETUP_MIGRATION_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS session_worktree_setup (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    worktree_path TEXT NOT NULL,
    generation TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )
  `,
] as const

/** Durable claim and acceptance receipt for crash-safe, at-most-once Setup dispatch. */
export const SESSION_WORKTREE_SETUP_RECEIPT_MIGRATION_STATEMENTS = [
  `
  ALTER TABLE session_worktree_setup
  ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'pending'
    CHECK (dispatch_state IN ('pending', 'claimed', 'accepted'))
  `,
  `
  ALTER TABLE session_worktree_setup
  ADD COLUMN claim_token TEXT
  `,
  `
  ALTER TABLE session_worktree_setup
  ADD COLUMN accepted_at INTEGER
  `,
] as const

export const CURRENT_EXTENSION_LIFECYCLE_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS extension_lifecycle_state (
    extension_id TEXT NOT NULL,
    scope_kind TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    trusted INTEGER NOT NULL DEFAULT 0,
    granted_capabilities_json TEXT NOT NULL,
    content_hash TEXT,
    package_version TEXT,
    approved_build_plan_hash TEXT,
    build_status TEXT NOT NULL DEFAULT '${DEFAULT_EXTENSION_BUILD_STATUS}',
    build_log TEXT,
    reload_status TEXT NOT NULL DEFAULT '${EXTENSION_LIFECYCLE_RELOAD_STATUS_COLUMN.NOT_RELOADED}',
    last_reloaded_at INTEGER,
    sdk_range TEXT,
    sdk_compatible INTEGER NOT NULL DEFAULT 0,
    diagnostics_json TEXT NOT NULL,
    installed_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (extension_id, scope_kind, scope_id)
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_extension_lifecycle_scope
  ON extension_lifecycle_state (scope_kind, scope_id)
  `,
] as const

export const CURRENT_EXTENSION_PROJECT_OVERRIDE_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS extension_project_overrides (
    extension_id TEXT NOT NULL,
    scope_kind TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    project_path TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (extension_id, scope_kind, scope_id, project_path)
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_extension_project_overrides_project
  ON extension_project_overrides (project_path, disabled)
  `,
] as const

export const CURRENT_EXTENSION_STORAGE_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS extension_storage_items (
    extension_id TEXT NOT NULL,
    package_scope_kind TEXT NOT NULL,
    package_scope_id TEXT NOT NULL,
    storage_kind TEXT NOT NULL,
    storage_scope_kind TEXT NOT NULL,
    storage_scope_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (
      extension_id,
      package_scope_kind,
      package_scope_id,
      storage_kind,
      storage_scope_kind,
      storage_scope_id,
      key
    )
  )
  `,
  `
  CREATE INDEX IF NOT EXISTS idx_extension_storage_scope
  ON extension_storage_items (storage_scope_kind, storage_scope_id, extension_id)
  `,
] as const

export const CURRENT_EXTENSION_SCHEMA_STATEMENTS = [
  ...CURRENT_EXTENSION_LIFECYCLE_SCHEMA_STATEMENTS,
  ...CURRENT_EXTENSION_PROJECT_OVERRIDE_SCHEMA_STATEMENTS,
  ...CURRENT_EXTENSION_STORAGE_SCHEMA_STATEMENTS,
] as const
