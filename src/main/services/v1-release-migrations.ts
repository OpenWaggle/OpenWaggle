import { ISSUE_LINK_MIGRATION } from './issue-link-migration'
import { ISSUE_WATCH_MIGRATION } from './issue-watch-migration'
import { CHANGE_REQUEST_LINK_MIGRATION } from './change-request-link-migration'
import { CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION } from './change-request-review-draft-migration'
import { CHANGE_REQUEST_WATCH_MIGRATION } from './change-request-watch-migration'
import { CHAT_FOLDER_ATTACHMENT_MIGRATION } from './chat-folder-attachment-migration'
import { CHAT_FOLDER_DELETION_MIGRATION } from './chat-folder-deletion-migration'
import { CHAT_FOLDER_WORKSPACE_MIGRATION } from './chat-folder-workspace-migration'
import type { AppMigration } from './database-migrations'
import { EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION } from './extension-lifecycle-no-trust-migration'
import { HIVE_WAKE_CAUSE_MIGRATION } from './hive-wake-cause-migration'
import { KEPT_WORKTREE_DELETION_MIGRATION } from './kept-worktree-deletion-migration'
import { PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION } from './parallel-waggle-group-ceiling-migration'
import { PARALLEL_WAGGLE_GROUP_MIGRATION } from './parallel-waggle-migration'
import { ORCHESTRATION_UPDATE_HISTORY_MIGRATION } from './orchestration-update-history-migration'
import { REPORT_DELIVERY_WAKE_MIGRATION } from './report-delivery-wake-migration'
import { REPORT_WAKE_MIGRATION } from './report-wake-migration'
import { SCHEDULED_TASK_AUTHORITY_LIMITS_MIGRATION } from './scheduled-task-authority-limits-migration'
import { SESSION_AGENT_ORIGIN_MIGRATION } from './session-agent-origin-migration'
import { SESSION_PROJECT_MOVE_MIGRATION } from './session-project-move-migration'
import { SESSION_PROJECTION_PERFORMANCE_MIGRATIONS } from './session-projection-performance-migrations'
import { SESSION_RUN_AGENT_WORK_MIGRATION } from './session-run-agent-work-migration'
import { TANSTACK_SOURCE_REQUEST_KEY_MIGRATION } from './tanstack-source-request-key-migration'
import { TERMINAL_OWNERSHIP_MIGRATION } from './terminal-ownership-migration'
import { WORKSPACE_KIND_SETTING_MIGRATION } from './workspace-kind-setting-migration'

/**
 * The app migrations from 80 onward, in ledger order: the v1 performance work's, then the ones
 * added after it.
 */
export const V1_RELEASE_MIGRATIONS: readonly AppMigration[] = [
  ...SESSION_PROJECTION_PERFORMANCE_MIGRATIONS,
  SCHEDULED_TASK_AUTHORITY_LIMITS_MIGRATION,
  HIVE_WAKE_CAUSE_MIGRATION,
  SESSION_AGENT_ORIGIN_MIGRATION,
  SESSION_RUN_AGENT_WORK_MIGRATION,
  REPORT_DELIVERY_WAKE_MIGRATION,
  CHAT_FOLDER_WORKSPACE_MIGRATION,
  CHAT_FOLDER_DELETION_MIGRATION,
  CHAT_FOLDER_ATTACHMENT_MIGRATION,
  SESSION_PROJECT_MOVE_MIGRATION,
  TERMINAL_OWNERSHIP_MIGRATION,
  WORKSPACE_KIND_SETTING_MIGRATION,
  ORCHESTRATION_UPDATE_HISTORY_MIGRATION,
  KEPT_WORKTREE_DELETION_MIGRATION,
  EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION,
  REPORT_WAKE_MIGRATION,
  CHANGE_REQUEST_LINK_MIGRATION,
  PARALLEL_WAGGLE_GROUP_MIGRATION,
  CHANGE_REQUEST_WATCH_MIGRATION,
  PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION,
  CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION,
  TANSTACK_SOURCE_REQUEST_KEY_MIGRATION,
  ISSUE_LINK_MIGRATION,
  ISSUE_WATCH_MIGRATION,
]
