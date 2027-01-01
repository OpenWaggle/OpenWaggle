export const LOCAL_SESSION_CURRENT_REVISION = 46 as const
/** Publishing a local repository to a host (`host-ui-revision-46.ts` says what a revision-45 Host lacks). */
export const LOCAL_SESSION_REPOSITORY_PUBLISH_REVISION = 46 as const
/** Background clones from a host picker or URL (`host-ui-revision-45.ts` says what a revision-44 Host lacks). */
export const LOCAL_SESSION_BACKGROUND_CLONE_REVISION = 45 as const
/** Favorite projects and Project use (`host-ui-revision-44.ts` says what a revision-43 Host lacks). */
export const LOCAL_SESSION_PROJECT_FAVORITES_REVISION = 44 as const
export const LOCAL_SESSION_REPOSITORY_CLONE_REVISION = 43 as const
export const LOCAL_SESSION_ISSUES_REVISION = 42 as const
export const LOCAL_SESSION_PULL_REQUESTS_PAGE_REVISION = 41 as const
export const LOCAL_SESSION_USAGE_LIMIT_RESUME_REVISION = 41 as const
export const LOCAL_SESSION_HOST_RESTART_REVISION = 41 as const
export const LOCAL_SESSION_MEMORY_PROVIDERS_REVISION = 40 as const
export const LOCAL_SESSION_WORKTREE_TOOLS_REVISION = 40 as const
export const LOCAL_SESSION_PARALLEL_WAGGLE_OPERATIONS_REVISION = 40 as const
export const LOCAL_SESSION_EXTENSION_INSTALL_REVISION = 39 as const
export const LOCAL_SESSION_REPORT_WAKE_REVISION = 39 as const
export const LOCAL_SESSION_PARALLEL_WAGGLE_REVISION = 39 as const
export const LOCAL_SESSION_KEPT_WORKTREES_REVISION = 38 as const
export const LOCAL_SESSION_MEMORY_REVISION = 37 as const
export const LOCAL_SESSION_FIRST_RUN_REVISION = 37 as const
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
 * Revision 24 adds the MCP Host UI channels behind the MCP page, the composer and the
 * `openwaggle mcp` management commands (ADR 0051): reading the merged configuration, enabling
 * and exposure changes, adding, removing, and installing servers (Registry search and install
 * included), inspecting a server, signing in and out, importing from other tools, the MCP App
 * catalog (`mcp:list-app-catalog`), a Session's MCP switch (`mcp:get-session-enabled`,
 * `mcp:set-session-enabled`), the slash menu's Pi extension commands
 * (`agent:list-extension-commands`), `sessions:begin-project-removal`, and the options argument of
 * `sessions:delete`.
 * Revision 25 adds the Archived items page: one searchable list of archived sessions and branches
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
 * `working` (ADR 0030, amended 2026-12-14).
 * Revision 37 adds Memory (#622, ADR 0088); revision 36 shipped in beta.55. Its Host UI channels
 * (`HOST_UI_REVISION_37_REQUIRED_CHANNELS`) read and revert a `save_note` change from the
 * conversation, list the notes Sessions saved, and serve the Memory page; `sessions:delete` and
 * `sessions:delete-archived-sessions` take `deleteSavedNotes` and answer with `savedNotes`. A query
 * `search` may set `chats: true`. An interaction may name its `respondents` and carry a `note`
 * approval, and the answer an automated caller gives one only a person answers is refused with
 * `interaction-requires-person`. A revision-36 Host decodes the query, the delete options and the
 * channel names exactly and would reject them, and a revision-36 client would reject the new
 * interaction fields, so the window narrows to 37: an older client is refused, and a revision-37
 * app that finds a revision-36 Host waits for it to drain (`host_upgrade_pending`).
 * Revision 37 also carries the first-run dialog's Host UI channels (`first-run:detect-ollama`,
 * `first-run:connect-ollama`, `first-run:prepare-sample-project`, `host-ui:first-run-v1`, #619),
 * added before 37 shipped.
 * Revision 38 names the worktree a Session deletion kept because the Session's project folder no
 * longer exists (#634); revision 37 shipped in beta.56. A local-ui `delete` answers
 * `keptWorktreePath`, `sessions:delete` and `sessions:delete-archived-sessions` answer
 * `keptWorktrees`, the sessionless `session-deletion-kept-worktree` event says the Host kept one,
 * and `sessions:claim-kept-worktree-notices` (`HOST_UI_REVISION_38_REQUIRED_CHANNELS`) hands those
 * startup recovery kept to one window at a time, since recovery runs before the Host listens; they
 * go once the window names them and calls `sessions:acknowledge-kept-worktree-notices`, or return
 * to the windows after 30 seconds. The event carries an absolute path, so only the desktop app
 * receives it (`DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS`). A revision-37 desktop app decodes
 * sessionless events exactly and would reject the new kind, and a revision-37 Host does not know
 * the channels, so the window narrows to 38: an older client is refused, and a revision-38 app that
 * finds a revision-37 Host waits for it to drain (`host_upgrade_pending`).
 * Revision 38 also carries the Session Summary's Usage section (`providers:get-usage`, #511,
 * ADR 0091), added before 38 shipped: how much of a provider's usage allowance is used, as
 * normalized rows the Host reads with the stored credential.
 * Revision 38 also carries the usage-limit pause (#511, ADR 0092), added before 38 shipped: a
 * person-only confirm interaction's `usageLimit` (the limit, the offered model choices, the reset
 * time), the confirm response's `usageLimit` choice (continue on a model or wait for the reset),
 * `auto_retry_start`'s `retriesAt` for the wait the person chose, and the desktop notification
 * target kind and reason `usage-limit` for the one notice per provider.
 * Revision 38 also carries Restart now's stop (#667), added before 38 shipped: the Host UI channel
 * `agent:interrupt-runs-for-update` stops every active Run as `local-user:app-update`, so a
 * transcript says the app's update stopped it. The same change adds optional query fields (an
 * active turn's `activity`, `status` and `read`'s `activeRunActivity` and `activeRunStartedBy`)
 * and a turn checkpoint's `stoppedBy`; query outcomes and Host UI results are not decoded exactly,
 * so those alone would not have needed a revision.
 * Revision 39 installs extensions from npm, git, a zip or a folder (issue #671, ADR 0096); revision
 * 38 shipped in beta.57. Its Host UI channels (`HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS`) install,
 * update, remove and list installed extensions, for the desktop app and `openwaggle extensions`,
 * which may call them as a local-machine caller without a profile. A revision-38 Host does not know
 * the channels, so the window narrows to 39: an older client is refused, and a revision-39 app that
 * finds a revision-38 Host waits for it to drain (`host_upgrade_pending`).
 * Revision 39 also carries report wake, added before 39 shipped: sender-declared `wake` on
 * `report` (`sessions:report-wake-v1`, ADR 0030 amendment) and `sessions:wake-for-pending-reports`
 * (`HOST_UI_REVISION_39_REPORT_WAKE_CHANNELS`, ADR 0059 amendment).
 * Revision 39 also carries background warming for Settings > Worktrees (ADR 0060), added before 39
 * shipped: `worktrees:inventory` accepts an optional `{ refresh?: boolean }` argument for manual
 * Refresh, each entry may carry its cached `reclaimableSpace`, and the desktop-only sessionless
 * `worktree-inventory-changed` event tells open Settings > Worktrees pages when a background
 * refresh or space measurement updated the Host's warm cache.
 * Revision 39 also carries Parallel Waggle (ADR 0100), added before 39 shipped: its Host UI
 * channels (`HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS`) list, save and delete Lineups, read
 * and set the page-wide defaults, list and read the Host-owned groups of peer root Sessions, and
 * create a group, add an Attempt, start a Fusion, Keep one member, archive a group, detach a
 * member, rename a group or retry a held Attempt. The sessionless `parallel-waggle-group-changed`
 * event publishes each group's summary.
 * Revision 40 runs Memory providers together (ADR 0097): Comb and the extension Memory providers
 * the person turned on. Its Host UI channels (`HOST_UI_REVISION_40_REQUIRED_CHANNELS`) list the
 * providers, turn one on or off or move where new notes are saved, count and copy notes between
 * two providers, and import notes from Hermes, OpenClaw or a Markdown file, and the desktop-only
 * `memory-providers-changed` event tells the windows that a provider or its notes changed. A
 * revision-39 Host does not know the channels, so the window narrows to 40: an older client is refused, and a
 * revision-40 app that finds a revision-39 Host waits for it to drain (`host_upgrade_pending`).
 * Revision 40 also carries thinking-level choice for the usage-limit pause (issue #689, ADR 0092
 * amendment), added before 40 shipped (beta.57 shipped revision 38): the confirm interaction's
 * `usageLimit` adds optional `thinkingLevel` and `choiceThinkingLevels`, and the Continue answer
 * adds optional `thinkingLevel`, which `session-control-v2` `request-respond` exact-decodes.
 * Revision 40 also carries the Usage & Cost page's Usage layouts, added before 40 shipped:
 * `usage-cost:get-layout` answers one layout (Projects, Models, or Hives & sessions) for a range.
 * Revision 40 also carries the Hive's worktree actions, added before 40 shipped: the
 * `session-control-v2` `worktree-remove` and `worktree-recreate` commands, whose outcomes clients
 * decode exactly, and the `session-query-v2` `worktrees-list` query, which a revision-39 Host
 * decodes exactly and would reject.
 * Revision 40 also carries the Parallel Waggle operations of callers other than the window (v1.1, ADR
 * 0106), added before 40 shipped: the `parallel-waggle-v1` contract (`sessions:parallel-waggle-v1`)
 * that `openwaggle waggle`, the `openwaggle_waggle` MCP tool and the `hive` tool's Parallel Waggle
 * action send. It is a Session Control style contract, authorized as launching a Session is.
 * Revision 40 also carries Ask other models and the default Lineup of the Waggle Mode page (v1.1),
 * added before 40 shipped: the Host UI channels `HOST_UI_REVISION_40_PARALLEL_WAGGLE_CHANNELS`, for
 * the desktop app alone, where the person starts a group from a message of an existing Session and
 * chooses the default Lineup of their own scope or the project's.
 * Revision 40 also carries saved approvals listed as an object, added before 40 shipped:
 * `authorization-grants:list` answers `{ grants, machineUnreadable? }` rather than a bare list, so
 * Settings can say when this machine's approvals could not be read.
 * Revision 41 adds the Pull requests page (issue #702, ADR 0108); revision 40 shipped in beta.58.
 * Its Host UI channels (`HOST_UI_REVISION_41_REQUIRED_CHANNELS`) list requests across hosts for a
 * view and filters (`change-requests:list`), count those waiting on the person's review
 * (`change-requests:figure`), check and apply the person's writes
 * (`change-requests:write-candidate`, `change-requests:write-confirmed`), keep a review's draft
 * (`change-requests:review-draft`), start a Session on a request's branch
 * (`change-requests:work-on`) and name the Sessions linking each listed request
 * (`change-requests:linked-sessions`). `change-request:read`, a revision-40 channel, reads the
 * page's sections by a request's address and takes a third argument, both of which a revision-40
 * Host decodes exactly and would reject. The desktop-only `change-requests-changed` event names a
 * request the change-request service saw change, a kind a revision-40 desktop app decodes exactly
 * and would reject. So the window narrows to 41: an older client is refused, and a revision-41 app
 * that finds a revision-40 Host waits for it to drain (`host_upgrade_pending`).
 * Revision 41 also lets a usage-limit pause try again and resume at its reset (issue #735, ADR 0092
 * amendment). The confirm answer's `usageLimit` adds the choice `try-again`, which
 * `session-control-v2` `request-respond` exact-decodes; the pause's `usageLimit` adds optional
 * `resumesAt`; and `settings:update` takes the app-wide `resumeAtUsageLimitReset`. A revision-40
 * Host would refuse the answer and the setting. The new request field is optional, so a stored
 * beta.58 audit node still decodes.
 * Revision 41 also finds a stale Session Host and restarts it (#707, ADR 0110), added before 41
 * shipped. `local-host-v1` gains the `status` operation, which answers the Host's instance and
 * process ids, whether a process it starts can look up its user, and its active Runs and running
 * Actions, and the stop's `purpose: 'restart'`, which interrupts the Host's Runs at once as
 * `local-user:host-restart` and answers with its process id. A revision-40 Host decodes the
 * request exactly and would reject both, and a revision-40 client would reject the status answer.
 * Revision 42 adds linked issues and the Issues page channels (issue #702 PR 6a/6b); revision 41
 * shipped in v1.0.0-beta.59 without them. Its Host UI channels (`HOST_UI_REVISION_42_REQUIRED_CHANNELS`)
 * manage Session-linked issues (`linked-issues:list|summaries|link|unlink`), read an issue's
 * sections (`issue:read`), list issues across hosts (`issues:list`), write and create issues
 * (`issues:write`, `issues:create`), read repository templates (`issues:templates`), and read
 * linked Sessions (`issues:linked-sessions`). The Host also publishes `session-issues-changed` and
 * the desktop-only `issues-changed` event. A revision-41 Host decodes channel names and event kinds
 * strictly and would reject them.
 * Revision 43 adds repository cloning from OpenWaggle (issue #702 story 69).
 * `change-requests:repository-clone` inspects a destination folder, clones with live progress and
 * cancellation, adds the folder as a project and continues into Work on this; `settings:update`
 * takes `lastCloneParentDirectory`; and the Host publishes the desktop-only sessionless
 * `repository-clone-progress` event. A revision-42 Host knows neither the channel nor the setting
 * key, and a revision-42 desktop app decodes sessionless events exactly and would reject
 * `repository-clone-progress`. So the window narrows to 43: an older client is refused, and a
 * revision-43 app that finds an older Host waits for it to drain (`host_upgrade_pending`).
 * Revision 44 adds Favorite projects and Project use; `host-ui-revision-44.ts` explains it.
 * Revision 45 adds background repository cloning (#702); `host-ui-revision-45.ts` explains it.
 * Revision 46 adds publishing a local repository (#702); `host-ui-revision-46.ts` explains it.
 */
export const LOCAL_SESSION_SUPPORTED_REVISIONS = [LOCAL_SESSION_CURRENT_REVISION] as const

export * from './local-session-protocol-capabilities'
