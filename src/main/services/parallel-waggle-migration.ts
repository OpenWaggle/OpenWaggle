import type { AppMigration } from './database-migrations'
import { PARALLEL_WAGGLE_GROUP_MIGRATION_ID } from './session-host-schema-identity'

/**
 * The Session Host's Parallel Waggle groups (ADR 0100, docs/specs/parallel-waggle.md). A group
 * owns the message that went to every model, the base commit the Attempts started from and its
 * automatic Fusion settings. A member is one of its root Sessions, an Attempt or a Fusion.
 *
 * `session_id` is empty while a member is planned but its Session is not launched yet: the group
 * and its members are written first, so a Host that stops mid fan-out finishes the launch at its
 * next start (its idempotency key, `parallel-waggle:<member id>`, makes the launch a replay).
 * Deleting a Session removes its member row; archived and detached members stay as history.
 * `auto_fusion_state` is the automatic Fusion's claim, written before it launches, so a reload
 * never starts it twice. `auto_fusion_member_id` names the Fusion the claim made, written in the
 * same transaction as its row. A claim with no member never planned a Fusion and is released at
 * the next start; one with a member stays claimed even after that Fusion's Session is deleted,
 * which removes its row (no foreign key on purpose).
 */
export const PARALLEL_WAGGLE_GROUP_MIGRATION = {
  id: PARALLEL_WAGGLE_GROUP_MIGRATION_ID,
  name: 'parallel-waggle-groups',
  statements: [
    `CREATE TABLE IF NOT EXISTS parallel_waggle_groups (
      id TEXT PRIMARY KEY NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      project_path TEXT,
      title TEXT NOT NULL,
      prompt_text TEXT NOT NULL,
      prompt_attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      variants_json TEXT,
      base_ref TEXT,
      base_commit TEXT,
      workspace_mode TEXT NOT NULL CHECK (workspace_mode IN ('separate-worktrees', 'shared-folder')),
      auto_fuse INTEGER NOT NULL DEFAULT 0 CHECK (auto_fuse IN (0, 1)),
      fusion_model TEXT,
      fusion_thinking_level TEXT NOT NULL,
      auto_fusion_state TEXT NOT NULL DEFAULT 'waiting'
        CHECK (auto_fusion_state IN ('waiting', 'started', 'skipped')),
      auto_fusion_claimed_at INTEGER,
      auto_fusion_member_id TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived', 'dissolved')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      closed_at INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_parallel_waggle_groups_status
      ON parallel_waggle_groups (status, created_at DESC, id)`,
    `CREATE TABLE IF NOT EXISTS parallel_waggle_members (
      id TEXT PRIMARY KEY NOT NULL,
      group_id TEXT NOT NULL REFERENCES parallel_waggle_groups(id) ON DELETE CASCADE,
      session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
      command_key TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('attempt', 'fusion')),
      model TEXT NOT NULL,
      thinking_level TEXT NOT NULL,
      member_index INTEGER NOT NULL CHECK (member_index >= 0),
      workspace TEXT NOT NULL CHECK (workspace IN ('worktree', 'shared-folder', 'chat-folder')),
      fusion_mode TEXT CHECK (fusion_mode IN ('answers', 'code')),
      fusion_source_member_ids_json TEXT,
      variant_label TEXT,
      launch_prompt TEXT,
      launch_attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      state TEXT NOT NULL DEFAULT 'preparing'
        CHECK (state IN ('preparing', 'running', 'needs-you', 'done', 'failed', 'stopped')),
      membership TEXT NOT NULL DEFAULT 'active'
        CHECK (membership IN ('active', 'archived', 'detached')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK ((role = 'fusion') = (fusion_mode IS NOT NULL))
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_parallel_waggle_members_session
      ON parallel_waggle_members (session_id) WHERE session_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_parallel_waggle_members_group
      ON parallel_waggle_members (group_id, role, member_index, id)`,
    `CREATE INDEX IF NOT EXISTS idx_parallel_waggle_members_command
      ON parallel_waggle_members (group_id, command_key)`,
  ],
} satisfies AppMigration
