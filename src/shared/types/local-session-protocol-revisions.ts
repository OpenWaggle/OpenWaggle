export const LOCAL_SESSION_CURRENT_REVISION = 36 as const
export const LOCAL_SESSION_REFUSAL_MESSAGES_REVISION = 36 as const
export const LOCAL_SESSION_PENDING_REPORTS_REVISION = 36 as const
export const LOCAL_SESSION_MACHINE_WORK_REVISION = 35 as const
export const LOCAL_SESSION_RUN_START_MODEL_REVISION = 34 as const
export const LOCAL_SESSION_CHATS_REVISION = 33 as const
export const LOCAL_SESSION_DESKTOP_NOTIFICATIONS_REVISION = 31 as const
export const LOCAL_SESSION_WORKTREE_INVENTORY_REVISION = 30 as const
export const LOCAL_SESSION_SESSION_DATA_REVISION = 29 as const
export const LOCAL_SESSION_HEARTBEAT_EFFICIENCY_REVISION = 28 as const
export const LOCAL_SESSION_HIVE_DEFAULTS_REVISION = 27 as const
export const LOCAL_SESSION_SCHEDULED_TASKS_REVISION = 26 as const
export const LOCAL_SESSION_ARCHIVED_ITEMS_REVISION = 25 as const
export const LOCAL_SESSION_SOURCE_CONTROL_REVISION = 23 as const
export const LOCAL_SESSION_MCP_CONFIGURATION_REVISION = 24 as const
export const LOCAL_SESSION_FOLLOW_UP_EDIT_REVISION = 21 as const
export const LOCAL_SESSION_SESSION_SETTINGS_REVISION = 21 as const
export const LOCAL_SESSION_TITLE_REGENERATION_REVISION = 20 as const
export const LOCAL_SESSION_HOST_CONTROL_REVISION = 19 as const
export const LOCAL_SESSION_NATIVE_ACTIONS_REVISION = 17 as const
export const LOCAL_SESSION_RESOURCE_HOST_UI_REVISION = 16 as const
export const LOCAL_SESSION_WORKTREE_LAUNCH_REVISION = 15 as const
export const LOCAL_SESSION_UPDATE_REVISION = 14 as const
export const LOCAL_SESSION_TURN_DIFF_FILES_REVISION = 13 as const
export const LOCAL_SESSION_PROJECT_CATALOG_REVISION = 12 as const
export const LOCAL_SESSION_DESKTOP_SERVICE_REVISION = 11 as const
export const LOCAL_SESSION_AUTHORIZATION_GRANTS_REVISION = 10 as const
export const LOCAL_SESSION_WORKSPACE_AUTHORIZATION_REVISION = 9 as const
export const LOCAL_SESSION_STEERING_RECEIPT_REVISION = 8 as const
export const LOCAL_SESSION_MCP_AUTH_REVISION = 7 as const
export const LOCAL_SESSION_MCP_HOST_UI_REVISION = 6 as const
export const LOCAL_SESSION_LEGACY_HOST_UI_REVISION = 5 as const
export const LOCAL_SESSION_COMPACTION_REVISION = 4 as const
export const LOCAL_SESSION_WAGGLE_REVISION = 3 as const
/**
 * Revision 17 removes legacy action commands (ADR 0035). Revision 18 adds labelled launch steps,
 * local launches, and their new stages to worktree launch events and Run snapshots, which a
 * revision-17 client decodes exactly and would reject mid-stream; older clients must upgrade.
 * Revision 19 adds the `local-host-v1` stop command used by `openwaggle host stop` (ADR 0039).
 * Revision 20 adds the `sessions:regenerate-title` Host UI channel for Title regeneration (ADR 0043).
 * Revision 21 adds Follow-up edits (ADR 0044): the `queue-edit-begin`, `queue-edit-save`, and
 * `queue-edit-cancel` Session Control operations and the `renew-follow-up-edit-hold` Local UI
 * command. A revision-21 desktop app refuses an older Host at the handshake, and each of these
 * commands is revision-gated too, so none reaches a Host that cannot hold a Follow-up. Revision 21
 * also makes the thinking level Session state: the `sessions:set-thinking-level` and default
 * thinking-level Host UI channels, a Follow-up that carries no thinking level or Run authorization
 * override, `message` accepting both only when it starts a Run, no `queue-update-authorization`,
 * and the desktop-only `queue-adopt` that sends a needs-attention Follow-up as the user.
 * Revision 22 changes what an active Run snapshot holds: each text and reasoning part names its
 * content block (`contentIndex`), which a revision-21 client decodes exactly and would reject
 * mid-stream, so older clients must upgrade; and `degraded.messageCutShort` says whether the caps
 * cut the streaming message, since the omitted bytes count over the Run.
 * Revision 23 moves Session-coupled source-control work to the Host (ADR 0048): the Change request
 * inspector, merge validation and the confirmed merge, Session working-path checks, and Git Output
 * recording, because the desktop window's database is isolated and cannot see Sessions.
 * Revision 24 adds the MCP Host UI channels behind Settings > MCP, the composer and the
 * `openwaggle mcp` management commands (ADR 0051): reading the merged configuration, enabling
 * and exposure changes, adding, removing, and installing servers (Registry search and install
 * included), inspecting a server, signing in and out, importing from other tools, the MCP App
 * catalog (`mcp:list-app-catalog`), a Session's MCP switch (`mcp:get-session-enabled`,
 * `mcp:set-session-enabled`), the slash menu's Pi extension commands
 * (`agent:list-extension-commands`), `sessions:begin-project-removal`, and the options argument of
 * `sessions:delete`.
 * Revision 25 adds Settings > Archived items: one searchable list of archived sessions and branches
 * with Archive facet counts (`sessions:query-archived-items`), its Select all
 * (`sessions:list-archived-item-refs`), and restoring many items, or archiving them again to undo
 * that, in one call (`sessions:set-archived-items`), and permanently deleting only the selected
 * sessions that are still archived (`sessions:delete-archived-sessions`); the Local UI `delete`
 * command gains `requireArchived` for it, checked inside the removal fence.
 * Revision 26 adds Scheduled tasks (ADR 0057, ADR 0058): the `scheduled-tasks-v1` contract that
 * lists, reads, creates, updates, deletes, and runs Heartbeats and Launch schedules, and the
 * `schedules:read` and `schedules:manage` Session capabilities a CLI client profile can be granted.
 * Revision 27 settles the Hive defaults before 1.0 (issue #352): a queue change's outcome names the
 * Follow-ups still queued `remainingFollowUpIds` (it was `followUpIds`) and a withdraw adds
 * `withdrawnFollowUpIds`, which a revision-26 client decodes exactly and would reject; a catalog
 * `workingPath` means the caller's whole project; `list` takes `parentSessionId`; `spawn` takes a
 * `title`; a queued Follow-up reports its queue state; and Session summaries carry `depth`.
 * Revision 28 makes Heartbeats cheap and finite before 1.0 (issue #388): a Scheduled task carries
 * `heartbeat` settings (Stop condition, Wake check and its approval, idle Auto-pause), a run its
 * `wakeCheck` and Run `outcome`, a Heartbeat target its own `modelId`/`thinkingLevel`, with the
 * `approve-wake-check` and `report-outcome` operations and an `outcome-recorded` effect, all of
 * which a revision-27 client decodes exactly and would reject; and creating a Heartbeat with no
 * way to finish is refused with `stop_condition_required`.
 * Revision 29 bounds what the desktop window reads of a Session (v1 performance, B5/D5): the tree
 * carries no node content (`SessionTreeNode`), the workspace returns a transcript window and omits
 * content the caller holds (`sessions:get-workspace`'s third argument), the detail returns only
 * appended messages for a cursor (`sessions:get-detail`'s second argument), the tree filter
 * searches on the Host (`sessions:search-tree`, which a cursor resumes after appends), and a
 * Session's turns' changed files are read in one call (`sessions:turn-diff-files:list`), and the provider catalog takes a scope
 * (`providers:get-models`'s second argument). A detail cursor may also bound the messages to the
 * newest `maxMessages`, and the detail then says where they start (`messagesWindow`). A
 * `session-list-changed` event for a pin or a read receipt carries `catalogOnly`, so windows do
 * not read the Session again. A revision-28 window reading a content-free tree
 * would show empty labels, so older clients must upgrade.
 * Revision 30 adds Settings > Worktrees across every project (ADR 0060): the inventory
 * (`worktrees:inventory`), Reclaimable space (`worktrees:measure`), Archive & remove
 * (`worktrees:archive-and-remove`), and Automatic worktree removal's record
 * (`worktrees:automatic-removal-log`, `worktrees:acknowledge-automatic-removal`). Removing an
 * archived Session's worktree through `git:worktrees:remove` keeps its Workspace binding.
 * Revision 31 adds Desktop notifications (ADR 0062): the sessionless `desktop-notification-shown`
 * and `desktop-notification-withdrawn` events, which a revision-30 client decodes exactly and would
 * reject, the `desktopNotifications` setting, and `desktop-notifications:list`, the notifications
 * still outstanding, which the desktop app reads for its Notification badge when it connects.
 * Revision 32 settles machine output for 1.0 (ADR 0063): every refusal names its error `kind`
 * (`kind` on rejected outcomes and query errors, `errorKind` on error frames), which a
 * revision-31 client decodes exactly and would reject.
 * Revision 33 adds Chats (ADR 0076): `sessions:create-chat` creates a Session with no project in
 * a Chat folder of its own, a lifecycle `create` or `launch` may name a Chat instead of a
 * project, Session summaries and details name the Chat folder (`chatFolderPath`), a Workspace
 * may be a `chat-folder`, and a Scheduled task's Launch target may have `projectPath: null` (a
 * new chat each run, with no `workspace`), which a revision-32 client decodes exactly and would
 * reject. Deleting a Session moves the Chat folder it owns to the Trash:
 * `sessions:chat-folder-contents` names that folder and its file count for the delete dialog,
 * `sessions:owned-chat-folder-count` counts the Chat folders several Sessions own for the
 * confirmation of deleting them, and a local-ui `delete` names a folder that stayed
 * (`keptChatFolderPath`). Attachment
 * preparation may be `forChat`, which takes a type the reader refuses as the new `file`
 * attachment kind, and every attachment delivered to a Chat is copied into its Chat folder. The
 * person moves a Chat to a project with `sessions:move-to-project` (local-ui-v1
 * `move-to-project`), and a moved Session's details say so (`movedFromChat`). `sessions:chat-folder-files` lists
 * the files in the Chat folder a Session works in, or else owns, for the header's Files button.
 * Revision 34 lets a `message` or `start` that starts a Run on an idle Session set the Session's
 * model (`input.modelId`, a canonical `provider/model` reference), as it sets the thinking level:
 * a revision-33 Host decodes the input exactly and would reject it. Before admission the Host
 * refuses a model the Session's project refuses (`model_provider_restricted`) or does not list
 * (`model_not_found`); a `message` that would be queued with a model is then refused with
 * `model_requires_idle_session`.
 * Revision 35 moves machine work into the Session Host (ADR 0079): the Host answers the
 * channels each area lists under `host-ui-machine-channels/`, and one persistent desktop
 * connection carries `machine` frames, which run in lanes, and machine streams, whose frames the
 * client acknowledges (`stream-ack`). The sessionless `client-request`, `provider-sign-in-status`
 * and `git-operation-progress` events are new, which a revision-34 client decodes exactly and
 * would reject. The supported window narrows to this one revision: a revision-35 desktop app owns
 * no terminal, so it cannot serve an older Host's terminal operations, and an older app is refused.
 * A revision-35 app that finds an older Host offers only 35; the older Host answers
 * `host_upgrade_pending` and the app waits for it to drain and hand over.
 * Revision 36 lets a rejected outcome say why in a sentence for the person (`message`): a refused
 * Workspace handoff names the submodule, or the state of the target Workspace, that stopped it,
 * and the desktop app shows that sentence where the handoff was asked for. A revision-35 client
 * decodes rejected outcomes exactly and would reject one that carries it. Settings > Worktrees
 * also names work in a submodule that Remove would refuse (`submodule-work`, which Automatic
 * worktree removal keeps), a kind a revision-35 window does not know.
 * Revision 36 also adds `sessions:list-pending-reports`: the reports sent to a Session that no
 * model request has read yet, with each sender's title, which the composer lists read-only until a
 * model request reads them (ADR 0059, amended 2026-12-14).
 * Revision 36 also adds two optional outcome keys a revision-35 client would reject: a report
 * outcome's `openHelpRequests` and `note` (ADR 0059, amended 2026-12-14), and an accept outcome's
 * `reopenedForRunId`, when work the parent sent was still running and the Delegation reopened as
 * `working` (ADR 0030, amended 2026-12-14). A query `search` may set `chats: true` (#622).
 */
export const LOCAL_SESSION_SUPPORTED_REVISIONS = [LOCAL_SESSION_CURRENT_REVISION] as const

export const LOCAL_SESSION_REVISION_2_CAPABILITIES = [
  'events:subscribe',
  'events:replay',
  'sessions:mutate-v2',
  'sessions:query-v2',
  'sessions:snapshot',
  'access:profiles-v1',
  'ui:mutate-v1',
] as const

export const LOCAL_SESSION_REVISION_3_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_2_CAPABILITIES,
  'waggle:run-v1',
  'waggle:cancel-v1',
] as const

export const LOCAL_SESSION_REVISION_4_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_3_CAPABILITIES,
  'ui:compact-v1',
] as const

export const LOCAL_SESSION_REVISION_5_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_4_CAPABILITIES,
  'host-ui:invoke-v1',
] as const

export const LOCAL_SESSION_REVISION_6_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_5_CAPABILITIES,
] as const

export const LOCAL_SESSION_REVISION_7_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_6_CAPABILITIES,
  'host-ui:mcp-auth-v2',
] as const

export const LOCAL_SESSION_REVISION_8_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_7_CAPABILITIES,
  'sessions:steer-receipt-v1',
] as const

export const LOCAL_SESSION_REVISION_9_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_8_CAPABILITIES,
  'host-ui:workspace-authorization-v1',
  'host-ui:visualization-source-v1',
] as const

export const LOCAL_SESSION_REVISION_10_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_9_CAPABILITIES,
  'host-ui:authorization-grants-v1',
] as const

export const LOCAL_SESSION_REVISION_11_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_10_CAPABILITIES,
  'desktop:services-v1',
] as const

export const LOCAL_SESSION_REVISION_12_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_11_CAPABILITIES,
  'host-ui:session-project-catalog-v1',
] as const

export const LOCAL_SESSION_REVISION_13_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_12_CAPABILITIES,
  'host-ui:turn-diff-files-v1',
] as const

export const LOCAL_SESSION_REVISION_14_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_13_CAPABILITIES,
  'updates:channel-v1',
] as const

export const LOCAL_SESSION_REVISION_15_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_14_CAPABILITIES,
  'events:worktree-launch-v1',
] as const

export const LOCAL_SESSION_REVISION_16_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_15_CAPABILITIES,
  'host-ui:session-resources-v1',
] as const

export const LOCAL_SESSION_REVISION_17_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_16_CAPABILITIES,
  'host-ui:native-actions-v1',
  'host-ui:project-model-persistence-v1',
] as const

export const LOCAL_SESSION_REVISION_18_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_17_CAPABILITIES,
  'events:launch-steps-v1',
] as const

export const LOCAL_SESSION_REVISION_19_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_18_CAPABILITIES,
  'host:stop-v1',
] as const

export const LOCAL_SESSION_REVISION_20_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_19_CAPABILITIES,
  'host-ui:session-title-regeneration-v1',
] as const

export const LOCAL_SESSION_REVISION_21_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_20_CAPABILITIES,
  'sessions:follow-up-edit-v1',
] as const

export const LOCAL_SESSION_REVISION_22_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_21_CAPABILITIES,
  'events:run-snapshot-content-v1',
] as const

export const LOCAL_SESSION_REVISION_23_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_22_CAPABILITIES,
  'host-ui:source-control-v1',
] as const

export const LOCAL_SESSION_REVISION_24_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_23_CAPABILITIES,
  'host-ui:mcp-configuration-v1',
] as const

export const LOCAL_SESSION_REVISION_25_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_24_CAPABILITIES,
  'host-ui:archived-items-v1',
] as const

export const LOCAL_SESSION_REVISION_26_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_25_CAPABILITIES,
  'scheduled-tasks:v1',
] as const

export const LOCAL_SESSION_REVISION_27_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_26_CAPABILITIES,
  'sessions:hive-defaults-v1',
] as const

export const LOCAL_SESSION_REVISION_28_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_27_CAPABILITIES,
  'scheduled-tasks:heartbeat-efficiency-v1',
] as const

export const LOCAL_SESSION_REVISION_29_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_28_CAPABILITIES,
  'host-ui:session-data-v1',
] as const

export const LOCAL_SESSION_REVISION_30_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_29_CAPABILITIES,
  'host-ui:worktree-inventory-v1',
] as const

export const LOCAL_SESSION_REVISION_31_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_30_CAPABILITIES,
  'host-ui:desktop-notifications-v1',
] as const

export const LOCAL_SESSION_REVISION_32_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_31_CAPABILITIES,
  'sessions:refusal-kinds-v1',
] as const

export const LOCAL_SESSION_REVISION_33_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_32_CAPABILITIES,
  'host-ui:chats-v1',
] as const

export const LOCAL_SESSION_REVISION_34_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_33_CAPABILITIES,
  'sessions:run-start-model-v1',
] as const

export const LOCAL_SESSION_REVISION_35_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_34_CAPABILITIES,
  'host:machine-work-v1',
] as const

export const LOCAL_SESSION_REVISION_36_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_35_CAPABILITIES,
  'sessions:refusal-messages-v1',
  'host-ui:pending-reports-v1',
] as const

export const LOCAL_SESSION_CAPABILITIES = LOCAL_SESSION_REVISION_36_CAPABILITIES
