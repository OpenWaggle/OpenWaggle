/**
 * Where a Session works (ADR 0010, ADR 0076). A Workspace resource is the opened checkout
 * (`local`), a managed Session worktree, or a Chat folder; only a Chat folder belongs to no
 * project.
 */
export function workspaceResourcesTableStatement(table: string) {
  return `
  CREATE TABLE ${table} (
    id TEXT PRIMARY KEY,
    project_path TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('local', 'managed-worktree', 'chat-folder')),
    working_path TEXT NOT NULL,
    lifecycle_state TEXT NOT NULL CHECK (
      lifecycle_state IN ('pending', 'materializing', 'ready', 'missing', 'releasing', 'failed')
    ),
    worktree_branch TEXT,
    worktree_base_ref TEXT,
    handoff_seed_ref TEXT,
    handoff_seed_base_ref TEXT,
    handoff_seed_state TEXT NOT NULL DEFAULT 'none' CHECK (
      handoff_seed_state IN ('none', 'pending', 'applied', 'failed')
    ),
    worktree_start_from_origin INTEGER NOT NULL DEFAULT 0 CHECK (
      worktree_start_from_origin IN (0, 1)
    ),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (project_path, working_path),
    CHECK ((kind = 'chat-folder') = (project_path IS NULL))
  )
  `
}

export const WORKSPACE_RESOURCE_INDEX_STATEMENTS = [
  `CREATE INDEX idx_workspace_resources_project_kind
   ON workspace_resources (project_path, kind, lifecycle_state, id)`,
  `CREATE INDEX idx_workspace_resources_working_path ON workspace_resources (working_path, id)`,
  // A Chat folder has no project, so the (project, path) pair cannot keep two from sharing a path.
  `CREATE UNIQUE INDEX idx_workspace_resources_chat_folder_path
   ON workspace_resources (working_path) WHERE kind = 'chat-folder'`,
] as const

/**
 * The Session that owns each Chat folder. It is kept apart from the Session's Workspace binding,
 * which says where a Session works now: a Chat moved to a project keeps its folder, and Worker
 * Sessions that work in their Queen's Chat folder never own it (ADR 0076).
 */
export const SESSION_CHAT_FOLDER_SCHEMA_STATEMENTS = [
  `
  CREATE TABLE session_chat_folders (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL UNIQUE REFERENCES workspace_resources(id),
    created_at INTEGER NOT NULL
  )
  `,
] as const

export const WORKSPACE_RESOURCE_SCHEMA_STATEMENTS = [
  workspaceResourcesTableStatement('workspace_resources'),
  ...WORKSPACE_RESOURCE_INDEX_STATEMENTS,
] as const
