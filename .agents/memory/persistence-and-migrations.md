# Persistence and migrations

SQLite and settings persistence: migration ids and rebuild hazards, adding columns,
Session Host migration bookkeeping, settings keys, SELECT column lists, better-sqlite3
versions, and empty legacy database files.
Load when adding a migration or settings key, or touching `database-*` or `store/` code.

## SELECT column lists are invisible to the type checker

`sql<SessionSummaryRow>` asserts the row shape; it does not verify the query selects those
columns. Three queries typed that way omitted `environment_mode` and `worktree_path`, so
every session in the list reported local mode with no worktree and the per-session git
indicators were absent. Typecheck, lint and the whole suite stayed green; it was found by
opening the app.

The columns now come from `SESSION_SUMMARY_COLUMN_NAMES` in `store/sessions/types.ts`,
interpolated as a fragment by `sessionSummaryColumns(sql)`. Three layers keep it closed:
the shared fragment, a repository-standards rule rejecting an inline column list in a
`sql<SessionSummaryRow>` query, and `store/__tests__/session-summary-columns.integration.test.ts`
which drives the real SQLite path. The detail-side `session-queries.ts` is exempted by name:
its `SessionSummaryRow` is a different type with `message_count` and table aliases.

Note the detail worth remembering: dropping a column fails the integration test but produces
**zero** typecheck errors. Types cannot see into a SQL string.

## Startup compatibility needs persisted-profile tests

Startup compatibility checks must exercise the complete SQLite-to-settings path with maps from older releases. A literal-key Effect `Schema.Record` requires every current command, so fill missing shortcut keys before strict persisted-settings validation; do not replace present malformed values. Zustand terminal layout version 2 also needs a `migrate` callback, otherwise it skips the existing merge decoder for version-1 layouts and logs an error while discarding their tabs. Both paths now have actual-store hydration regressions.

New settings must join `CURRENT_SETTINGS_KEYS` as well as the shared update schema, snapshot builder, and persistence plan. The global compaction threshold follows the same fail-closed saved-data contract: absence uses 80 percent, but a present invalid value remains untouched and blocks settings reads.

## Filed under "Generated Session titles (ADR 0043, October 2026)"

- Adding a Session Host migration needs three places beyond the migration list: the ID in `session-host-schema-identity.ts` plus `SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID`, and the identity in `currentIdentities` of `session-host-ledger-compatibility.ts`, or database bootstrap fails with "incompatible or mixed identities". Hand-written `CREATE TABLE sessions` fixtures in adapter tests need new columns too; cutover fixtures must keep the legacy shape.

## Filed under "Access Modes And Authorization Memory"

- Migration 24 is `pinned-sessions` and had already shipped. Never renumber or replace a migration id
  that users have applied.
- Rebuilding the `sessions` table is not safe: it is the parent of cascading foreign keys, and a
  rebuild under `PRAGMA foreign_keys = ON` deletes every node and pinned row with it. Add a column.
- SQLite has no `ADD COLUMN IF NOT EXISTS`, and the migration ledger only guards the same id. A column
  that exists under a different id fails the `ALTER` and takes boot with it, which is reachable
  whenever a migration is renumbered. Guard the column, not just the id.

## Filed under "Session Host authority and subscriptions are live boundaries"

The September 2026 terminal/browser merge preserves released setup migrations 26/27 and moves
the prerelease Hive identities 26–31 to 28–33. `session-host-ledger-compatibility.ts` plans only
exact known-name mappings, and the owner applies them descending in one transaction, preserving
timestamps. Read-only completion preflight recognizes old alpha ledgers without mutating them.
Unknown or mixed identities fail closed. Desktop owner/fence journals are migration 34; immutable
browser attachment metadata is migration 35. Never reuse the old bare numeric Hive IDs in tests.

The September 2026 native action verification reproduced a SQLite worker teardown abort on pristine
main with transitive better-sqlite3 12.11.1. Root and Effect SQLite now share 13.0.3, which includes the
upstream 13.0.2 worker-termination fix. Migration compatibility fixtures must create the historical
schema with a bounded migration list; creating today's tables and erasing later ledger entries
causes false duplicate-table failures as new non-idempotent migrations are added.

## Filed under "Expired provider credentials, refused Title models, empty legacy files (#357, October 2026)"

- A 0-byte `openwaggle.db` (no WAL frames) is absent for restore and cutover
  (`legacy-database-file.ts`). It blocked `recovery restore-pre-cutover`, and on a fresh install
  the cutover tried to migrate it and failed with "no such table: _migrations". `recovery status`
  lists leftover `openwaggle.db` and top-level `session-host.sqlite` under `legacy`.
- Fixed by #371: `session-host-upgrade-blockers.ts` opened the live Host database with
  `node:sqlite` inside the Host process. It now reads through the Host's connection, and
  `check:repository-standards` rejects `node:sqlite` outside browser import (see the
  one-SQLite-library entry under Renderer And Session Memory).

## A foreign-keys-off rebuild fails only on new broken references (December 2026)

Migration 91 (`chat-folder-workspaces`) rebuilds `workspace_resources` to make `project_path` nullable. A rebuild runs with `withForeignKeysOff: { rebuiltTable }` (`database-migration-types.ts`); the runner (`database-migration-runner.ts`) compares `PRAGMA foreign_key_check` rows that reference the rebuilt table before and after, and fails only when they grew. A database that already had broken references elsewhere still migrates; one the rebuild broke does not. SQLite cannot widen a CHECK or drop NOT NULL in place, so this is the pattern for the next such change.

## Migration ids of issue #577 (December 2026)

92 is Chat folder deletion, 93 Chat folder attachments and 94 `session-project-moves` (`SESSION_PROJECT_MOVE_MIGRATION_ID`). Scheduled tasks with no project needed no migration. A table added by a migration also goes into `session-host-target-schema.ts` and the ledger list in `session-host-ledger-compatibility.ts`.

## A renamed settings key is copied, not moved (PR 1 of #597, December 2026)

Migration 96 (`default-workspace-kind-setting`, `workspace-kind-setting-migration.ts`) copies
`defaultSessionEnvironmentMode` to `defaultWorkspaceKind` with `INSERT ... SELECT ... ON CONFLICT
DO NOTHING`. A value already under the new key wins. It copies rather than moves because a copy is
cheaper and safer than a move. Keeping the old row is not for older apps:
beta.53 and every earlier release refuse a ledger above 94 (`SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID`),
so they cannot open the database at all after 95 or 96. Beta.53 added no migration, so its
database meets 95 and 96 exactly as a beta.52 one does. Nothing deletes the row meanwhile: `listStoredSettings` reads
only `CURRENT_SETTINGS_KEYS` and skips the rest, so an unknown key needs no allow list. 95 is the
terminal ownership journal (package B), 96 this copy.
`settings-workspace-kind-legacy-profile.unit.test.ts` builds a real beta.52 database
(`APP_MIGRATIONS` up to 94, settings in beta.52 shapes), opens it through the runtime so 95 and 96
both apply, and reads the setting through the real store.

**1.0 cleanup:** delete the `settings_store` row with key `defaultSessionEnvironmentMode`
(`LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY`) in a migration, then drop the constant.

## Deleting a Session whose worktree was never made (PR #610)

- Deleting a Session bound to a pending managed Workspace (New worktree picked, never sent) journals no worktree and deletes the Workspace row in the transaction that deletes the Session's row, unless another Session is bound to it (`session-deletion-journal.ts`). Before PR #610 the planned folder was journaled, the Host's removal admission refused a Workspace that was not `ready`, and the delete failed after the row was gone. `commitSessionDeletion` also refuses a Session that alone holds a `materializing` or `releasing` worktree, and `recoverPendingDeletions` first deletes unbound pending managed Workspaces (a pending row is written and removed with its binding in one transaction, so an unbound one is a leftover).
- Deleting a pending managed-worktree row answers its handoff snapshot (`DELETE … RETURNING` in `session-row-deletion.ts`), and the deletion adapter releases it with `releaseWorkspaceHandoffSeed` after the commit, in a Session deletion and in the startup forget; a failed release is a warning and never fails the delete, and a Host that dies between the two leaves the ref under `refs/openwaggle/workspace-handoffs/`. A pending row is not proof that no folder exists: a first send stopped between `git worktree add` and `setSessionWorktree` leaves the folder, which Settings > Worktrees removes. In `recoverPendingDeletions` only the forgetting of unbound pending worktrees is guarded; a failure to list the pending deletions still ends the recovery.

## Migration 97 drops a table key by rebuilding (December 2026)

97 is `orchestration-update-history` (`ORCHESTRATION_UPDATE_HISTORY_MIGRATION_ID`): it rebuilds `session_orchestration_updates` without its `(delegation_id, source_run_id, state)` key, with `withForeignKeysOff` and `skipIfColumns: kind` so a fresh target schema skips it. The table and its indexes come from one place (`orchestrationUpdatesTableStatement`, `ORCHESTRATION_UPDATE_INDEX_STATEMENTS` in `session-host-orchestration-schema.ts`), which recreates the `idx_fk_*` indexes migration 82 added and a new `(delegation_id, created_at, id)` index that leads the `delegation_id` foreign key the dropped key used to. A new attention cause (`run_lost`) is read from the updates instead of widening the `delegation_contracts.attention_cause` CHECK, which would have meant rebuilding the parent of every Delegation table.

## Migration 98 journals a kept worktree (#634, December 2026)

98 is `kept-worktree-deletion` (`KEPT_WORKTREE_DELETION_MIGRATION_ID`, `kept-worktree-deletion-migration.ts`): one `ALTER TABLE session_deletion_operations ADD COLUMN kept_worktree_path TEXT`, nullable, with `skipIfColumns: kept_worktree_path` so a fresh target schema skips it. A deletion writes the path before it forgets the Workspace of a worktree whose project folder is gone, and every phase that finishes the deletion reads it back, so recovery after a later failure still names the folder. A downgrade below 98 fails closed as for any new ledger identity. Behaviour: `git-and-worktrees.md`.

## Migration 99 reads Trust out of extension rows (ADR 0096, December 2026)

99 is `extension-lifecycle-no-trust` (`EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION_ID`, `extension-lifecycle-no-trust-migration.ts`), a `run` migration that skips a database without `extension_lifecycle_state` and sets `enabled = 1` on rows with `enabled = 0` that were written once (`installed_at = updated_at`) or record a load failure (`reload_status = 'failed'`). The rule, its reasons and its known misses: `extensions.md`. A downgrade below 99 fails closed.

## Migration 100 records sender-declared report wake (December 2026)

100 is `report-wake` (`REPORT_WAKE_MIGRATION_ID`, `report-wake-migration.ts`): one `ALTER TABLE cross_session_reports ADD COLUMN wake INTEGER NOT NULL DEFAULT 0 CHECK (wake IN (0, 1))`, with `skipIfColumns: wake` so a fresh target schema skips it. Pre-existing rows default to `0` so historical pending reports never wake an idle parent on upgrade. A downgrade below 100 fails closed. Behaviour: `hive-wake.md`.

## Migration 101 creates and backfills Linked change requests (#702, December 2026)

101 is `session-change-request-links` (`CHANGE_REQUEST_LINK_MIGRATION_ID`, `change-request-link-migration.ts`): it creates `session_change_request_links` and its `request_key` index (`SESSION_CHANGE_REQUEST_LINK_SCHEMA_STATEMENTS`, `IF NOT EXISTS`, since a fresh target schema has both), then links each Session's newest 50 change-request Outputs (`MAX_SESSION_CHANGE_REQUEST_LINKS` in `@shared/types/linked-change-request`) as `composer` links; the Outputs stay. `runMigrations` executes a migration's `run` before its `statements`, so a `run` that writes to a table the migration creates must create it itself: 101 does both in `run` and has no `statements`. A test that starts from the harness's target schema hides that order, so the upgrade test drops the table at 100 first. `SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID` was 101 until migration 102, so a downgrade below the supported maximum fails closed. Behaviour: the Linked change request entry in `CONTEXT.md` and issue #702.

## Migration 102 stores Parallel Waggle groups (ADR 0100, unreleased)

102 is `parallel-waggle-groups` (`PARALLEL_WAGGLE_GROUP_MIGRATION_ID`, `parallel-waggle-migration.ts`): `parallel_waggle_groups` and `parallel_waggle_members`. A member's `session_id` is NULL while it is planned (the group and its members are written first, in one transaction, then launched with the key `parallel-waggle:<member id>`, so a restart finishes a fan-out as a replay). `session_id` and `group_id` cascade: deleting a Session deletes its member row, and archived or detached members stay as history. `auto_fusion_state` plus `auto_fusion_claimed_at` and `auto_fusion_member_id` are the automatic Fusion's once-only claim: `claimAutoFusion` moves `waiting` to `started`, `insertAutoFusionMember` writes the Fusion's row and records its id in one transaction, and start-up releases only a claim with no member id. The member id has no foreign key on purpose, so a Fusion whose Session was deleted stays claimed and is never made again. `findMembersByCommandKey` is scoped by group. `SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID` is 106 (see below), so a downgrade below it fails closed.

103 is the change request watch (`CHANGE_REQUEST_WATCH_MIGRATION_ID`); 104 is `parallel-waggle-group-ceiling` (`PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION_ID`, `parallel-waggle-group-ceiling-migration.ts`): two nullable columns on `parallel_waggle_groups`: `authorization_ceiling` (CHECK `ask-for-approval` or `yolo`) and `authority_json` (`{capabilities, scope, workingDirectory}`). NULL is a person's group; a group an agent, profile or schedule started holds the caller's ceiling, capabilities and scope, and every nested launch, fork and message of the group is made with them as `hive launch` would (ADR 0106). The migration is unreleased, so both columns are in 104.

105 is `change-request-review-drafts` (`CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION_ID`, issue #702 story 41): `change_request_review_drafts`, one row per request keyed by `linkedChangeRequestKey`, and `change_request_review_draft_comments`, which cascade with their draft (the adapter also deletes them itself on clear). `IF NOT EXISTS`, as the fresh target schema has both; the upgrade test drops them at 104 and compares `sqlite_master` with the fresh schema's. The adapter deletes a draft left with no body and no comments, so reads answer null.

106 is `tanstack-source-request-key-case` (`TANSTACK_SOURCE_REQUEST_KEY_MIGRATION_ID`, `tanstack-source-request-key-migration.ts`, #702 PR 5, unreleased): it folds TanStack Source request keys stored with capitals, in links, watches, review drafts and their comments. It runs in `run`, not `statements`: it folds with JavaScript's `toLowerCase()`, as `linkedChangeRequestKey` does, since SQLite's `lower()` folds ASCII only and a decoded URL name can hold other letters. A row already under the folded key stays; otherwise the newest spelling wins (`linked_at`, `updated_at`), and every draft's comments join the surviving draft. A second run changes nothing. `SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID` is 106.
