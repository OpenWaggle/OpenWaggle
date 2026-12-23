# Remote access

The plan for reaching OpenWaggle on other computers (ADR 0079, ADR 0080, ADR 0081, December
2026): the standalone Session Host, Environments, pairing, Routes, the Network Session transport,
the browser client and OpenWaggle Portal, what PR 1 built, and the facts about the code that shaped it.
Load when planning or building any of those, or when a change touches what moves into the Host
(git, workspace files, terminals, provider sign-in, attachments, Browser preview, secure storage).

## What is decided

- Issue #597 is the one place that lists every decision and tracks the work. Stage 1 ships as
  three PRs: the Host owns machine work, the Host runs with no Electron API, the standalone
  Host for servers. Each links to #597 with "Part of".
- Stage 1, a standalone Session Host that owns machine work, blocks `1.0.0-rc.1` (ADR 0079,
  ADR 0040 amendment). Stages 2 to 5 are post-v1 minors (ADR 0080): network access for the desktop
  app, the browser client, OpenWaggle Portal with sealing on every route, then extras.
- Vocabulary is in `CONTEXT.md`: Environment, Environment identity, Pairing link, Paired client,
  Route, Sealed connection, Session protocol, Network Session transport, Compatibility window,
  Repository identity, OpenWaggle Portal, Portal plan, Relay allowance, Relay ceiling. "Session
  environment mode" is Workspace kind in the glossary, the code, the UI and the docs.
- Portal is closed source and lives outside this repository. Do not add its server code here.
- Stage 1 includes a server form of the install command; stage 2 adds setup from the desktop app
  over SSH. A standalone Host never updates itself unless the person opts in.
- The standalone build is Linux only: x64 supported, ARM64 a preview outside the Compatibility
  promise. The installer never installs the Host as root unless a flag says so. With no app
  connected the Host starts the installed app briefly to show a Desktop notification.
- The rule for what moves: anything acting on the computer where the work lives runs in the Host;
  anything acting on the client's window or desktop stays. The audit of the 179 GUI-main handlers
  (68 move, 14 split, 87 stay, 10 deferred to stage 2) is attached to issue #597's work. Git moves
  as one unit because its mutation lock is per process. (Since PR #610 the lock also holds across processes, through `openwaggle-mutation.lock`.) Agents keep driving the app's visible
  tab when the app is connected locally and use the Host's headless browser otherwise.
- PR 1 is built on `ow/remote-access-host-owns-machine-work` in eight packages (A foundation with
  Session protocol revision 35, B terminals, C git, D workspace files, E sign-in and keys, F
  attachments, G config reads, H the Workspace kind rename), each on its own branch and merged
  back by an integrator. Issue #597 tracks it; draft PR #599.
- Terminals outlive an app crash for 10 minutes and close at once on a clean quit. The paused
  notice covers terminals only after an unclean Host stop and blocks only archive, delete and
  worktree removal for the affected Sessions (ADR 0079).
- No dependency for it has been approved.

## What is built (PR 1, December 2026)

- Built, on the PR 1 branch: Session protocol revision 35 only; the Session Host runs git and
  source control, workspace files and their watcher, terminals, provider sign-in and API and web
  search keys, attachments, and the Pi and project config reads; the window relays them
  (`hostHandle`, `relayingHandle`, `machineHandle`) and keeps windows, dialogs, the clipboard,
  Browser preview and the 10 deferred handlers. Host migrations 95 (terminal journal) and 96
  (`defaultWorkspaceKind`). The ADR 0079 implementation notes hold the details.
- Not built: the Host without Electron (PR 2), the standalone Linux Host and server install
  (PR 3), and everything of stages 2 to 5 (Environments, pairing, Routes, the network transport,
  the browser client, Portal).
- Integration check (December 2026): no `typedHandle` in `src/main/ipc` does a revision 35 channel's
  work; `sessions:resources:prepare-attachment` is a `typedHandle` that only relays, to keep its
  current-Session checks. Call sites against main: `typedHandle` 183 to 105, `hostHandle` 123 to
  175, `relayingHandle` 1 to 13, `machineHandle` 0 to 10. `gui-composition-root.unit.test.ts`
  fails if the window's startup graph reaches node-pty, the PTY service, the git services,
  provider sign-in or the Host attachment and workspace file operations.

## PR 2 ledger: Electron the Host-run code still reaches

PR 1 adds no `electron` import to Host code. These paths reach Electron through a
`src/main/desktop-shell` binding or `desktop-ui`, and PR 2 gives each a non-Electron adapter.

| Area | Call | Through | PR 2 replacement |
|---|---|---|---|
| Terminals | `appLifecycle.version` in `adapters/terminal/host-terminal-service-factory.ts` | app-lifecycle binding | build identity constant |
| Terminals | `appPaths.userData` in `adapters/terminal/terminal-history-directory.ts` | app-paths binding | Host state root |
| Terminals | node-pty built for the Electron ABI | native build | Node or Bun build (PR 3 spike) |
| Terminals | `DISPLAY`/`WAYLAND_DISPLAY` when the Host starts outside a graphical session | inherited environment | take them from the connected desktop app |
| Workspace files, Chat delete | `osShell.trashItem` in `adapters/workspace-entry-mutations.ts` and `trashChatFolder` (`adapters/sqlite-session-projection-repository.ts`) | os-shell binding | freedesktop trash or a Host trash folder |
| Web search keys | `secureStorage` (`safeStorage`) and `appPaths` in `adapters/web-search/web-search-key-store.ts` | secure-storage, app-paths bindings | owner-only file store |
| Attachments | `appPaths.userData` in `utils/attachment-temp-files.ts` and `utils/attachment-temp-directory.ts` | app-paths binding | Host state root |
| Attachments | sharp, heic-decode | native build | native rebuild per runtime |
| MCP and provider sign-in, no app connected | `openExternal` in `session-host/host-browser-page.ts` | `desktop-ui` | print the link |
| Profile staging | `appPaths.userData` in `application/access-profile-operation.ts` | app-paths binding | Host state root |
| Profile staging | `secureStorage` in `session-host/profile-credential-storage.ts` and `profile-credential-destination-support.ts` | secure-storage binding | owner-only file store |
| Profile staging and workers | `adapters/process-entries/child-script-launcher.ts` (bound installer, owned files) | child-runtime binding | Node child runtime |
| Feedback | `appLifecycle.version` and `process.versions.electron` in `utils/feedback-report-sources.ts`, read by `application/session-host-diagnostics-operation.ts` | app-lifecycle binding; process info | build identity; report the runtime |
| Git | `isPackaged`, `appRoot` in `adapters/git-worktree-service.ts` | app-lifecycle, app-paths bindings | build identity, install root |
| Git | revert all and stacked-action confirmations are window dialogs (`desktop-ui`), and a stacked-action cancel comes only from a live window | window | a client confirms and cancels over the protocol |
| Browser bridge | the app's own tabs | stays in the client | none |
| Every binding | each `desktop-shell/*` module imports its `adapters/electron/*` adapter at load, so any row here loads `electron` | binding modules | a Host composition root that binds Node adapters |
| Host start | `appLifecycle` (`disableHardwareAcceleration`, `exit`, `onBeforeQuit`, `version`), `appPaths.logs` and `userData`, `desktopWindows.installWindowPolicy`, `systemIntegration.setActivationPolicy` in `session-host-cli-entry.ts`; `appPaths` in `session-data.ts`; `appLifecycle.commandLine` in `startup-timing.ts` | app-lifecycle, app-paths, desktop-windows, system-integration bindings | a Node entry point with signal handlers and the Host state root |
| Host start | `systemIntegration` as the single-instance lock in `session-host/legacy-session-writer-fence.ts` | system-integration binding | a lock file |
| Error reporting | `@sentry/electron/main` and `electron` in `adapters/electron/error-reporting/sentry-main-error-reporter.ts`; `appLifecycle.version`, `appPaths.userData` in `error-reporting.ts` | direct import; bindings | `@sentry/node` |
| Database, stores | `appPaths.userData` in `services/database-service.ts`, `adapters/filesystem-session-resource-store.ts`, `adapters/filesystem-inline-visualization-service.ts`, `adapters/filesystem-automatic-worktree-removal-log.ts`, `adapters/session-scratch-sweep-background.ts` | app-paths binding | Host state root |
| Workspace files | `WorkspaceFileDesktopActions` (`adapters/desktop-workspace-file-actions.ts` over `desktop-ui.ts`, provided in gui-runtime; the app builds the editor command in `workspace-external-editor-launcher.ts`) | window only | the window reveals and opens itself; the Host bundle carries neither |
| MCP | `secureStorage` in `adapters/mcp/encrypted-mcp-secret-vault-service.ts` and `adapters/pi/mcp/openwaggle-mcp-credentials.ts`; `appPaths.userData` in `adapters/mcp/credentials/mcp-build-state-paths.ts` | secure-storage, app-paths bindings | owner-only file store; Host state root |
| Project actions | `appLifecycle.version`, `appPaths.userData` in `adapters/project-actions/host-action-run-service.ts` and `host-workspace-preparation-service.ts` | app-lifecycle, app-paths bindings | build identity; Host state root |
| Scheduled tasks | `appLifecycle.version` in `adapters/scheduled-tasks/wake-check-process.ts` | app-lifecycle binding | build identity |
| Docs bundle | `appLifecycle.isPackaged` in `adapters/filesystem-docs-bundle-service.ts` | app-lifecycle binding | build identity |
| Extensions | `appPaths.userData` in `adapters/filesystem-extension-manager-service.ts` and `filesystem-extension-package-repository.ts`; `networkFetch.guardExtensionEgress` (Electron `net` session) in `adapters/extension-egress/trusted-main-network-egress.ts` | app-paths, network-fetch bindings | Host state root; an egress guard on Node `fetch` |
| Desktop notifications | `showNativeNotification`, `removeDeliveredNativeNotification`, `openDesktopApp` in `adapters/electron-desktop-notification-host-presenter.ts` and `session-link-forwarding.ts` | `desktop-ui` | start the installed app to post it (ADR 0079); a server shows nothing |
| Desktop app reopen | `appLifecycle.isPackaged`, `appLifecycle.onActivate`, `systemIntegration.setActivationPolicy`, `launchExternalApplication` in `desktop-app-reopen-forwarding.ts`, which `index.ts` runs in the Session Host and CLI processes (#606) | app-lifecycle, system-integration bindings; `desktop-ui` | start the installed app from the client; a server does nothing |
| Loaded, not called by the Host | `session-host/local-session-host-launcher.ts` (`launchHeadlessBackgroundProcess`, `appLifecycle`, `appPaths`), reached through `application/source-control-settings-access.ts` and `gui-session-command-router.ts` | `desktop-ui`; bindings | split the window-only router out of the Host graph |

How the table was checked (package C revision 3): an import walk from `session-host-cli-entry.ts`
through `runtime.ts` and every static or literal dynamic import, type-only imports dropped,
listing each module that imports `electron`, a `desktop-shell/*` binding or `desktop-ui`. The
window modules it also reaches (`adapters/electron/electron-main-window.ts`,
`renderer-protocol.ts`) come only through the `desktop-shell/desktop-windows` binding, which
the Host uses for `installWindowPolicy` alone.

Checked and gone: the Host's `invalidateGitStatusCache` no longer calls `broadcastToWindows`; the
window broadcasts `git:working-tree-changed` after a relayed mutation.

## Where a Host drain comes from (question 30, decided December 2026)

- Decision (answer A): quick actions (commit, checkout, new terminal, attachments) keep working
  while an update waits for a Run, and a draining Host refuses them only while it really stops.
- Waiting is not draining. **Restart when idle** (`update-restart.ts`, `ipc/updater-handler.ts`)
  asks `agent:list-active-runs` every 3 s and installs at zero; `updater-handler.unit.test.ts`
  pins that it sends nothing else. `host-update-stop.ts` `waitForRuns` polls the same way before
  its stop. **Restart now** interrupts the Runs through Session commands, not a drain.
- `requestDrain` callers: `'stop'` from the host command (`local-session-command-frame.ts`), no
  deadline for `host stop` (CLI only; the desktop app is refused), 10 s
  (`UPDATE_HOST_STOP_DEADLINE_MS`) for the update stop the app sends as it quits to install or
  `host stop --update` sends; `'upgrade'` from a newer local client's handshake
  (`local-session-handshake.ts`); `'recovery'` from Run coordination, export supervision and
  recovery, explicit Waggle command failures, context delivery acknowledgement and a failed
  claimed operation.
- A same-revision app stays connected to a draining Host for long after a CLI `host stop` while
  Runs continue, during a recovery drain, and when a newer CLI meets the Host while the older app
  still runs (a package manager replaced the app files). The install script does not cause it:
  `host stop --update` leaves a Host alone while the app is open.

## Stage 2 notes from the PR 1 reviews

- "Desktop only" is routing, not authorization: any holder of `local-user.credential` that says
  `clientKind: 'gui'` becomes `gui:local-user` and may send machine frames.
- Image uploads are keyed by upload id only, and content searches by window (`window:<id>`) only.
  With more than one client the key must gain the caller.
- `requestClientAction` sets `expiresAt` on the Host's clock and the client compares it with its
  own, which breaks across machines with skewed clocks.
- `composer:file-suggest` authorizes its folder like every other workspace file channel; a remote
  client needs the same folder authorization the desktop has.
- Terminal environment: a Host started by the CLI drops the launching terminal's session variables
  (`launching-terminal-environment.ts`); one started outside a graphical session has no `DISPLAY`
  (ledger row above).

## Facts about the code when this was decided (1.0.0-beta.43)

- About 118 IPC handlers were Host-routed (`hostHandle`) and about 179 ran in the GUI main process
  (`typedHandle`): browser-preview 38, git 19, workspace-files 18, terminal 11, app 11, auth 7,
  attachments 4, source-control 4, and smaller groups. The renderer reaches main through one seam,
  `src/renderer/src/shared/lib/ipc.ts`.
- Electron `safeStorage` (`src/main/desktop-shell/secure-storage.ts`) was used by the MCP secret
  vault, MCP credentials and CLI profile credentials. Provider credentials are Pi's owner-only
  `~/.pi/agent/auth.json`, and `local-user.credential` is an owner-only file.
- The Host accepted exactly one Session protocol revision (`LOCAL_SESSION_SUPPORTED_REVISIONS` has
  one entry), so the Compatibility window is new work, not a setting.
- Host UI commands (settings, MCP, extensions, worktrees) were accepted only from `gui:local-user`.
- `environmentMode` was in 59 source files, the `sessions.environment_mode` column and the
  `defaultSessionEnvironmentMode` setting, and in no CLI, MCP or docs surface, so the rename breaks
  no Covered surface.
- There was no durable Host identity, only a per-start host instance ID.
- Provider sign-in already had device-code, manual-code and "Copy sign-in link" flows, and parked
  requests hold a Run with an optional `interactionTimeoutMs`. Both cover a server with no browser
  and nobody watching.
- ADR 0079 lists what still relied on the Host being an Electron process: Desktop notifications
  with no app connected (ADR 0062, behind the `DesktopNotificationHostPresenter` port) and updating
  a standalone Host. Background start does not: `src/main/background-start.ts` writes a
  LaunchAgent, an XDG autostart entry or the Windows Run key that runs `<app> -- host start`. Those
  start at login, so a server still needs a start-at-boot form.

## Checked outside the repository (2026-12-07)

- T3 Code's server keeps its secrets in owner-only plain files on every platform
  (`apps/server/src/auth/ServerSecretStore.ts`) and uses ACP only between its server and
  third-party agents.
- Agent Client Protocol defined one transport, stdio; a remote transport was still being specified.
- npm had `node-datachannel` 0.33.7 (MPL 2.0), `werift` 0.29.3 (MIT) and
  `@chainsafe/libp2p-noise` 17.0.0 (Apache-2.0 or MIT). None is tested in this codebase.
- Cloudflare Realtime TURN was 0.05 USD per GB with the first 1,000 GB a month free. Idle Durable
  Objects that can hibernate were not billed for duration.

## Rex, for comparison (public docs read 2026-12-07, version 0.1.0, source not seen)

- Rex (Superlogical, Mitchell Hashimoto) has the same shape as stages 1 and 2: a server that owns
  the work, a local app that is a client of its own server, Unix socket or named pipe only by
  default, SSH as the recommended route with no open port, plain HTTP refused without a flag, and
  a connection with full power.
- It has no pairing, accounts or relay. It trusts the SSH login or the Tailscale identity, and
  its docs say a full authentication and authorization system is planned.
- Two ideas are recorded in ADR 0080 as stage 2 questions: Tailscale built into the server, and
  a CLI that builds itself from the connected server's API description.

## Unverified

- `better-sqlite3` and the Pi SDK under Bun, for the standalone Host build.
- Trademark availability for "OpenWaggle Portal". "OpenWaggle" itself is not registered yet; the
  maintainer registers both together. The domain is settled: Portal lives under `openwaggle.ai`
  on an origin of its own (`portal.openwaggle.ai`).

## Machine work runs on its own connection, lanes and streams (revision 35, ADR 0079)

- Revision 39 (extension installs, `extensions:install-v1`, #671, ADR 0096) is now the only supported revision; 38 shipped in beta.57. Report wake (`sessions:report-wake-v1`, ADR 0030 & ADR 0059 amendments) and Parallel Waggle (`host-ui:parallel-waggle-v1`, ADR 0100) joined 39 before it shipped: `wake?: boolean` on `report`, `report_wake_requires_ancestor`, `sessions:wake-for-pending-reports`, the 14 `parallel-waggle:*` Host UI channels (Lineups, defaults, group reads and commands), and the desktop-only sessionless `parallel-waggle-group-changed` event. `host-ui-revision-39.ts` keeps `HOST_UI_REVISION_39_EXTENSION_INSTALL_CHANNELS` (which a local-machine caller without a profile may call, and which the extension dispatcher routes), `HOST_UI_REVISION_39_REPORT_WAKE_CHANNELS` (refused while draining), and `HOST_UI_REVISION_39_PARALLEL_WAGGLE_CHANNELS` (four reads in `_READ_ONLY_CHANNELS` and three file writes in `_SETTLING_CHANNELS` admitted while draining; group commands refused) apart and spreads all three into `HOST_UI_REVISION_39_REQUIRED_CHANNELS`; since all three features share the number, `unsupportedHostUiMessage` picks its text by channel; a revision-38 client gets `incompatible_protocol` and a revision-39 app waits for a revision-38 Host to drain (`local-session-machine-host-update.integration.test.ts`). Revision 38 (kept worktrees, `sessions:kept-worktrees-v1`, #634) followed 37, which shipped in beta.56. It adds `sessions:claim-kept-worktree-notices` and `sessions:acknowledge-kept-worktree-notices` (`HOST_UI_REVISION_38_REQUIRED_CHANNELS` in `host-ui-revision-38.ts`, refused while draining; the Session Summary's `providers:get-usage` joined 38 before it shipped (#511, `HOST_UI_REVISION_38_PROVIDER_USAGE_CHANNELS`) and is admitted while draining, being a bounded read; Restart now's `agent:interrupt-runs-for-update` joined it too (#667), admitted while draining since it ends work; the claim leases the worktrees startup recovery kept, held in Host memory by `kept-worktree-notices.ts`, to one window until it says it named them, since recovery runs before the Host listens), `keptWorktreePath` / `keptWorktrees` in delete answers and the desktop-only `session-deletion-kept-worktree` event; a revision-37 client gets `incompatible_protocol` and a revision-38 app waits for a revision-37 Host to drain. Revision 37 (Memory, `sessions:memory-v1`, #622) followed 36, which shipped in beta.55. A revision-36 client gets `incompatible_protocol` and a revision-37 app that meets a revision-36 Host gets `host_upgrade_pending` and waits for it to drain. Revision 36 (`sessions:refusal-messages-v1` from PR #610, plus `host-ui:pending-reports-v1` and `sessions:list-pending-reports` from PR #618, both before 36 shipped) followed 35, which shipped in beta.54. When 35 was current it was the only supported revision. Revision 34 shipped in beta.53 as the run-start model revision (#601) before PR 1 merged, so machine work took 35; `LOCAL_SESSION_RUN_START_MODEL_REVISION` stays 34. A revision-33 or 34 client (beta.52, beta.53) gets `incompatible_protocol`, and a revision-35 client that meets a revision-33 or 34 Host gets `host_upgrade_pending`, with or without blocking Runs, and waits for it to drain (`local-session-machine-host-update.integration.test.ts`). Its channels live per area in `src/shared/types/host-ui-machine-channels/<area>.ts`; `revision-35.ts` folds them into `HOST_UI_REVISION_35_*` and `MACHINE_V1_*`, and the revision mapping and read-only union already take them in. An area adds lines to its own file and routes them in `src/main/application/host-ui-<area>-dispatcher.ts`, never in the shared lists. Revision 37 also carries the first-run dialog (`host-ui:first-run-v1`, PR #619, `LOCAL_SESSION_FIRST_RUN_REVISION`): its `first-run:*` channels were written for 36, beta.55 shipped 36 without them, and they joined Memory in 37 before 37 shipped (`HOST_UI_REVISION_37_FIRST_RUN_CHANNELS` in `host-ui-revision-37.ts`, spread into the revision's list), with `agent-definitions:discover-imports` ("Bring your setup"), routed by the Agent definition dispatcher. `host-ui-first-run-dispatcher.ts` guards only the first-run list, because a guard over the whole revision list would take every revision-37 channel. A revision a release shipped is frozen: work added after the release takes the next number, with a drain case for the released Host in `local-session-machine-host-update.integration.test.ts`; until then, branches add to the unreleased revision. A new revision also extends the negotiation tuple in `schemas/local-session-negotiation.ts` and the lists in `types/local-session-protocol-capabilities.ts`.
- `machine` and `stream-ack` frames from any caller but the unscoped `gui:local-user` close the connection in the read loop (`machine_work_requires_desktop_user`), before a lane sees them. `dispatchHostMachineRequest` checks the caller again and refuses an unknown channel; the wire accepts any bounded channel name so lanes work while the lists are empty.
- `machine` frames run in `LocalSessionMachineLanes`, not in the read loop: one lane in order, lanes side by side. Bounds per connection: 256 lanes, 64 queued per lane, 1,024 frames and 16 MiB of decoded frames held from the read until the answer is written. Past one, the read loop writes a `machine_lane_backpressure` refusal and waits for it, so a client that floods and does not read stops being read. Before this a flood held 1.3 GB (`local-session-machine-flood.integration.test.ts`).
- `LocalSessionMachineOutbox` hands at most 8 serialized frames to the writer, strictly first in, first out: a freed slot starts the next waiter's send in the same turn (a resolver handover let a later write reach the writer first). It counts every frame's bytes from `write` until the write ends and closes the connection past 256 MiB, or past 32 MiB once no write ended for 4 s (a timer). Before this, unread 4 MiB answers on 256 lanes held +1,030 MB with the connection open. Answers are serialized once; one over its 1 MiB bound keeps its payload for the reserved path.
- While the Host drains, machine frames on channels an area lists as interactive or read-only (`MACHINE_V1_<AREA>_{INTERACTIVE,READ_ONLY}_CHANNELS`) still run; the rest get `host_draining`. A Host UI read-only channel of an area (`HOST_UI_REVISION_35_<AREA>_READ_ONLY_CHANNELS`) needs its drain decision, `admitted` or `refused`, in `src/main/session-host/__tests__/drain-decisions/<area>.ts`; the type fails until every listed channel has one, and `local-session-drain-admission.unit.test.ts` checks each against `isAdmittedWhileDraining`. A refused one goes in `WORKING_HOST_UI_READS` too. A Host UI channel that changes state but starts no work, such as answering or cancelling work already running or one short file write, goes in `HOST_UI_REVISION_35_<AREA>_SETTLING_CHANNELS`; the Host admits it while draining, and the same decisions file marks it `settles` with a comment.
- Startup cost: with `codeSplitting: false`, `import()` is inlined, so laziness inside the bundle changes neither `main.startup.*.bytes` nor `main.startup.modules`. Package A added 31 KB and 31 modules of its own source (base f146de717: 9,610,909 bytes, 4,935 modules). A lazy module file would duplicate the logger, schema and Effect modules it shares with the bundle, so the integrator raises the budgets instead. The Host makes a connection's machine state only on the desktop app's first machine frame.
- Machine streams (`connection.openStream`) write bounded 1 MiB frames inside the 256 MB outbound budget and share a credit of 8 MiB and 1,024 frames per connection. The client returns it with `stream-ack { kind: 'received', through }` once per stream per turn, also for a frame whose data it could not decode. A producer awaits `send`; a stream with 64 frames waiting for credit closes. A closed stream's frames still in the outbox keep their credit until written. Without credit a paused reader let the Host queue a whole 64 MiB burst in memory; the stream budget test fails then.
- The window's machine connection (`gui-machine-connection.ts`, module API in `gui-machine-client.ts`) opens on first use, rereads the endpoint before each attach, and reconnects with the event pump's backoff. The backoff resets only after a connection stayed up 10 s or answered a request. A waiting request shortens a sleep to 250 ms from its start, never less and never after an authentication refusal (each attempt counts toward the Host-wide throttle that also locks the CLI out); before this a request every 5 ms made 847 attempts in 5 s. `GuiMachineRequests` holds a request while its lane has 64 unanswered, the connection 1,024, 256 lanes or 16 MiB, so the Host never refuses the app for backpressure and a lane keeps its order. Requests are checked and serialized before sending, so a bad or oversized one fails alone as `GuiMachineRequestInvalidError`. `onGuiMachineReconnected` runs on every reconnect after the first connect, because the Host drops every stream of the old connection.
- Cancellation: `request(..., { signal, timeoutMs })` and `machineHandle`'s `signal` and `timeoutMs` end the caller's wait only (`GuiMachineRequestAbortedError.sent` says whether the Host got it). There is no cancel frame. An area that must stop Host work, such as a stacked git action or a terminal close, declares a cancel channel and sends it on another lane, keyed by an id the caller chose.
- Stream kinds come from the areas: `src/shared/schemas/machine-streams/<area>.ts` declares each kind's event schema and the area's `stream-ack` kinds, and `local-session-machine.ts` folds them into `MACHINE_STREAM_KINDS`, `MachineStreamData` and `machineStreamAckSchema`. `onGuiMachineStream` checks each event against its kind's schema. A new area stream file is one line in the fold, which the integrator adds.
- Sessionless `client-request`, `provider-sign-in-status`, `git-operation-progress`, `session-deletion-kept-worktree` (an absolute path, #634) and `worktree-inventory-changed` (ADR 0060, revision 39) reach only the `gui:local-user` caller with no profile and no Session filter (`receivesSessionlessHostEvent`, from the one list `DESKTOP_ONLY_SESSIONLESS_HOST_EVENT_KINDS`; a new kind there is a foundation change the integrator makes), never `openwaggle hive watch`; the first three never reach the renderer's Host event stream either (`session-host-sessionless-relay.ts` handles them in GUI main), while `session-deletion-kept-worktree` reaches `useKeptWorktreeNotice` and `worktree-inventory-changed` reaches open Settings > Worktrees pages (`useWorktreeInventory`). A `client-request` is opened once per request id (the hub replays on resubscribe) and never after `expiresAt`. `requestClientAction` publishes nothing when no desktop app holds the unscoped subscription.
- Known risks for the area packages: stream credit returns when GUI main reads a frame, not when the renderer consumes it, so B and D must bound GUI main's own buffering. A lost machine connection fails pending requests as "may have run" (`GuiMachineConnectionLostError`), and read-only machine channels get no replay.
- A held desktop connection keeps its operation holds, so it blocks a drain until the drain's deadline, as commands do.

## A Host argument schema must accept what the renderer really sends (package G QA, 2027)

- New Custom Preset on the Waggle Mode page sends `id: ''` and `createdAt: 0`. The repository validates a preset before it assigns an id, with a schema that refuses an empty one, so the button failed on main too. `saveWagglePresetOperation` now gives a preset with an empty or missing id a new UUID before decoding, and its argument schema requires a non-empty id.
- A moved channel's types say what the renderer may send; only its callers say what it does send. `src/renderer/src/__tests__/host-config-*-arguments.component.test.tsx` render the real callers with `host-config-api.test-support.ts`, which clones each call's arguments as Electron IPC does and answers it through `dispatchHostUiRequest` (JSON round trip and `hostUiV1RequestSchema` included). Use the same pattern when moving another renderer channel to the Host.
- `access-profiles:manage` and `standards:get-effective-agents` have no renderer caller (none on main either); they are tested with the preload API's types.
- A Summary or side panel read the stopping Session Host refuses must come back by itself (QA round 2 of #599). `session-host:resync-required` reaches the window after a Host restart: `invalidateSessionHostResyncQueries` (`shell/session-host-resync-queries.ts`) reads Project Actions again and every query in error, and `useGitRefresh` refreshes Git status, branches and the diff key as on focus. For a refusal no resync follows, the panel queries read again through `retryFailedRead` (`queries/failed-read-retry.ts`), backing off 5 s, 10 s, 20 s, 40 s, then every 60 s, and only for a failure waiting can heal (`sessionHostFailureHealsByWaiting` in `shared/domain/session-host-unreachable.ts`: the stopping sentence, or an unreachable-Host error name in Electron's text. Each such class extends `SessionHostUnreachableError` (`session-host/session-host-unreachable-error.ts`), whose `name` type is the shared list; `session-host-unreachable-names.unit.test.ts` reads `src/main` and checks the list equals the classes that extend it, and that every error class on a window's call path to the Host either extends it or is listed with why waiting does not heal it). Both ends of a window's call keep that name (QA round 6 of #599: with the Host killed or frozen, every `scheduled-tasks:execute` failure reached the renderer as a plain "Error: connect ECONNREFUSED <socket path>" or "Error: Timed out waiting for the Local Session Host.", so the Scheduled tasks poll stopped after one failure): `dispatchConfiguredGuiSessionCommand` wraps a failure in the user-facing detail but copies a marked error's `name`, and it and the Host UI relay (`invokeConfiguredHostUiRaw`) turn a raw failure of the Host's socket (one of the codes `isLocalSessionHostUnavailable` recognises, raised by a `connect`, `read` or `write` call) into `LocalSessionHostSocketError` ("The connection to the Session Host was lost before it answered, so a change may or may not have been made; check before you try again." only for a call that could change something whose `read` or `write` failed, so a Save does not read as if nothing happened; "The Session Host could not be reached." for a failed `connect`, which sent nothing, and for a read: a Host UI channel `isReadOnlyHostUiInvocation` accepts, a `session-query-v2` command, or a Scheduled tasks operation the Host files under `schedules:read`. A failed `read` or `write` can also come before the command frame is written, during negotiation in `openLocalSessionConnection`, and nothing tells the two apart, so a change that fails there still gets the cautious sentence; the code kept, so `isLocalSessionHostUnavailable` still recognises it) through `namedLocalSessionHostFailure`. The syscall matters: a code alone also comes from a credential file that cannot be read (`open`), a Host executable that cannot be started (`spawn`) and the Host's own answer (`LocalSessionClientProtocolError` keeps any code), and those show their own reason and do not heal by waiting. Replay still decides by code alone. A surface shows these through `ipcErrorMessage`, which drops Electron's prefix and the name; the Scheduled tasks surfaces do. "This Session has no active Workspace." and other refusals are not polled on a backoff; a 5 s poll for any error made a read that can never succeed cost the Host a request per query every 5 s. A failed read never polls faster than that backoff. A query that polls anyway (an active action run, a running Workspace setup, a working agent) reads again after the longer of its interval and the backoff for that many failures in a row, whatever the failure, and returns to its 1 s or 3 s interval on the first successful read. Keeping its interval for any failure (review of the round 4 and 5 batches) read a lasting refusal each second with no end: `useActionRuns` and `useWorkspacePreparation` compute the interval from `query.state.data`, which React Query keeps from the last successful read while the query is in error, so stale "running" data never changed, and during a drain a working agent's two reads were refused every 3 s. React Query's focus is a `visibilitychange` to visible, and the renderer default is `refetchOnWindowFocus: false`: Project Actions set it to `true`, and the Hive tree and relations, the resource catalog and the change request panel set `refetchFailedReadOnFocus` (`always` while in error, else `false`), so a panel stuck on a lasting refusal reads again when the window is shown again without adding reads to healthy panels. The retried reads: action runs, catalog and Workspace setup, the Action output panel (`useActionOutput`, its own 0.75 s timer, which passes a failure count to `retryFailedRead` with its interval and, having no query to invalidate, reads at once on `onSessionHostResyncRequired` with the count reset; QA round 6 measured it reading 0.75 s after each 10 s timeout of a frozen Host; the Terminal's Action output view, `createActionOutputFeed`, still retries every 2 s), the resource catalog (Outputs, Sources, change requests), the Hive section and panel, the change request panel. Scheduled tasks poll every 30 s and, after a failed read, back off by the same rule but never faster than 30 s (`scheduledTasksRefetchInterval` in `queries/scheduled-tasks.ts`, QA round 5: it failed every 30 s while the Host was down); the Host fires the tasks and collapses firings missed while it was down into one catch-up run (`firingTiming`), so the window's poll never skips or repeats one. The terminals list is re-sent on reconnect. The provider catalog is a Zustand store, not a query: `useProviderCatalogRecovery` (mounted in `App`) reloads it on `session-host:resync-required` and, while `catalogLoadFailure` holds a failure waiting can heal, after `retryFailedRead`'s backoff for that many failures in a row (QA round 4: Connections kept "Failed to load providers" after the Host was back until Retry). Those reloads pass `keepError`, so `loadError` stays until they settle: clearing it as each one started made the `role="alert"` banner leave and come back on every backoff tick, losing focus on Retry and announcing itself again. Before, `retry: false` and no interval while idle left Summary > Actions on "Reconnecting to actions…" until another Session was opened. `useQuery` results are tracked: a test hook must read `isError` during render or it never sees the change.
- What the window shows when it cannot reach or start its Host after startup (QA round 5 of #599, ownership lock held for 2 min): no window-level indicator exists. `GuiStartupStatus` (`app:startup-status-changed`, the startup error screen) is published only by the startup coordinator and never leaves `ready`; the renderer event bridge (`session-host-renderer-recovery.ts`) only logs while it retries (250 ms doubling to 4 s, then every 30 s after 10 failures) and sends `session-host:resync-required` when it is back; the desktop-tools paused notice is about quarantine, not reachability. A person sees only what a read or action that runs meanwhile reports: a panel read's error text, "Reconnecting to actions…" in Summary > Actions while the runs read is in error, "Failed to load providers: …" in Connections. A send goes through `dispatchGuiSessionCommand`, whose replay-safe retry calls `ensureLocalSessionHost` with the default 15 min takeover wait (`HOST_TAKEOVER_TIMEOUT_MS`), so the composer waits with the Run starting and no message until the Host answers or that wait ends.

## A polled Host read answers an expected failure (PR #610, QA round 20)

- A Host UI read that a window polls answers an expected failure instead of refusing it: `hostHandle` rethrows the Host's refusal and Electron logs every rejected `ipcMain.handle` call, so a worktree removed outside OpenWaggle logged three refusals a poll (PR #610, QA round 20). `git:status` answers `GitStatusUnavailable` (`not-git-repo` or `folder-missing`), which the status cache shares between reads in flight but does not keep; `project-actions:manage` catalog and discover answer `folder-missing`; `agent:get-context-usage` answers null. The same holds for `workspace-files:search`, `watch` and `read` (`folder-missing`), `syntax-themes:list` (an empty project catalog), `agent:list-extension-commands` ([] plus the Run's own), and the Change request panel (`git:session:verify-working-path` answers `{ owned: false }`).
- The Node Host entry (`host-main.ts`) imports `install-node-platform-services` first and runs on `PlatformServicesLive`; its secret files are synced before they are renamed or linked into place (ADR 0090).
- The desktop relay (`shared/schemas/desktop-relay.ts`) carries typed actions only, each with a Host caller: notify and withdraw-notification (the notification presenter), open-url (`openHostBrowserPage`: MCP sign-in and URL elicitation) and open-desktop-app {link?} (a notification click). The app builds each command line itself (`desktop-ui.ts`), so a Host never names a program; `desktop-relay-handler.ts` answers `refused` for an unknown action (reveal and open-in-editor included) or a non-Session link.
- Node applies a signal's default action (exit 143/130) until something listens, and `runMain` listens only after the 10 MB `host-main.js` loads, so `host-boot.js` listens for SIGTERM/SIGINT first and hands a heard signal over through `boot/host-early-quit-signals.ts`; only a signal before host-boot's first line (about 20 ms on Node, 60 ms as Electron-as-Node) still kills the Host. Every sealed store uses one key, `<userData>/session-host/secrets/host-secret-key.bin`.
- In a FUSE AppImage the pid in `run.<pid>/mounter` is not the process serving the mount: the runtime forks a second `--appimage-mount` with ppid 1, which a group HUP cannot reach; the launcher's `fusermount -uz` is what ends it. A CLI started while the app's Host is still binding launches a second Host through its own mount, which refuses the profile and cleans up (CI QA run 50288614117).
- A launched Host owns the profile only after it has loaded, so a launcher first writes its pid to `session-host/host-launch.pid` (boot shim prelaunch, `ensureLocalSessionHost`); a client finding no socket and no owner waits while another live process's claim is under 30 s old (`HOST_LAUNCH_CLAIM_MS`) instead of launching a Host that would refuse the profile. Two clients judging the profile free in the same instant can still both launch; the second exits on ownership.
- A launch claim is `<pid> <token>` and only the launch holding the token releases it: the boot shim's token travels in the prelaunch record (`launchClaim`), and a GUI that attaches to an already listening Host releases the shim's claim at once. A release is still read-then-remove, so a claim written in between can go with it; that launch then judges by ownership alone.
- A Node Host's `openExternal` rejects with `HostDesktopUiUnavailableError` (carrying `url`) after printing the link to stderr; callers hand the link back and never report a page opened. The Host log keeps only the link's origin, path and query names.
- `appimage-session-host.sh` writes `mounter` and `host` pid files in its `run.<pid>` folder; the next launch unmounts and stops (HUP the group, then KILL) a dead launcher's mounter once that launcher's Host is gone and its mount still exists and the image is still a mount point (`mountpoint -q`, else `/proc/self/mountinfo`). Its tests' teardown waits for every launcher, Host and mounter before removing the folder.
- `keychain-secret-move.json` (userData, 0600, durable) maps each keychain-sealed file to `{fileVersion: 'inode:size:mtime', movedAt, unopened}`, `movedAt` taken after the Host confirmed every item. An unreadable record is logged and read as empty; a denied or unavailable keychain records nothing and retries next start; a record without `movedAt` keeps every Host value.
- `secrets:import-sealed` comes only from the desktop app: items `{kind, name, value, replaceUnchangedSince?}`, answers `imported` or `kept`. Without it the Host keeps any value it has; with it a moved value replaces only an entry the Host has not written since (vault entries by `updatedAt`, MCP sign-ins by `OwnLayer.writtenAt` per key, profile credentials by `.host-credential` mtime), so a rollback cannot bring back an older sign-in.
- A Node Host logs an uncaught exception or unhandled rejection and keeps running whatever the Usage statistics setting (`host-process-failure-policy.ts`, installed first in host-main), as the Electron Host did; `@sentry/node` only captures. A quit signal during startup is remembered (`session-host-quit-signals.ts`).
- The Node lock file is written as a synced temp file then linked; an empty lock counts as held for 10 s; a live pid that started over 60 s after the lock's mtime (`ps -o etime=`, Windows `Get-Process`, env extended) is a reused id, an unreadable start time keeps it held, and a lock naming the Host's own pid that it does not hold is stale. A stale lock (Host lock, secret placement lock) is taken over under an exclusive `<lock>.takeover` (stale after 10 s): re-judged there and replaced by renaming a synced file over it, never moved aside, so its name never goes missing (`stale-lock-takeover.ts`). On Windows any failure to remove Chromium's lockfile but its absence counts as held.
- An Electron script or fixture that reaches a Host shell slot imports `desktop-shell/host-shell-electron` (`electron-entry-host-shell-binding.unit.test.ts`).
- Until Electron 46 (Node 26.15), CI runs only `scripts/host-node-26-tests.ts` and the Host smoke on Node 26, in Unit Tests (maintainer, 2026-12-17); a Host test missing from that list fails `host-node-26-tests.unit.test.ts`. After the Electron 46 upgrade everything runs on Node 26 alone. No Electron beta trial: upgrade once 46 is stable.
- The Host secret store's `create` and the profile credential import place a new file with `placeNewFile` (`secret-file-placement.ts`): link, or where links fail (EPERM, ENOTSUP, EXDEV) a `<target>.lock` (`wx`, `pid:uuid`), an absent-name check and a rename; then the folder is synced (not on Windows). A lock, not a checksum, because regenerating a torn Host key is safe only when no sealed file depends on it.
- A Run's MCP sign-in (Pi's `openUrl`) that cannot open hands the link back as a warning notice in the Run, through the context of the extension's latest handler (`createMcpRunNotices`).
- The Host build (`scripts/vite/main-host-entry.ts`) fails on a static or dynamic import of electron.
- Every Session Host launch starts `out/main/host-boot.js` (budget `main.host-boot.bytes`), which turns on the compile cache with the boot shim's rules and loads `host-main.js`; without it the Host compiled 10 MB on every start, +160-210 ms warm.

## The Host browser on Node (PR 2c, ADR 0094)

- The Host browser module (`host-browser-module.js`) and the Workspace handoff module are lazy modules the Host on Node loads too; `host-entry-graph.unit.test.ts` follows their dynamic imports into source, so code they share with the desktop browser preview lives in `src/main/adapters/browser-preview/`, not `adapters/electron/`. Every CLI command, `openwaggle browser` included, still starts after Electron's `whenReady` until a Node CLI entry exists (PR 3).
- The window's recovery wait probes the Host endpoint every 2 s (connect and close, no launch; `session-host-renderer-recovery-wait.ts`) and ends once something answers where nothing listened earlier in that recovery (also armed when the failed subscription's connect found nothing listening), so a Host the CLI starts during the 30 s launch backoff is reached within 2 s; a Host that answered all along keeps the full backoff. The window's outage `since` is when the outage began and holds until every reachability source is back; moving it made the unreachable notice flicker.
- A window command that delivers a message (send, Waggle send, promote) knows whether its frame went out (`onCommandWrite`): a transport failure after that is `GuiSessionMessageUnansweredError` (no Retry, row dropped from the transcript), one before it is `GuiSessionMessageNotSentError`; a frozen Host times out in negotiation, so its sends were not sent. An unconfirmed first send (`isSendUnconfirmed`) clears its firstSendRecovery.
- A Run missing from the snapshot after a `host-restarted` resync settles with `hostLost` (`vanishedRunSettlement`), so a Host death the window noticed only after the next Host was up reads as interrupted, not done.
- Pi's bash tool starts shells `detached`, so a SIGKILLed Host left them running. The Host records each bash call's process group in `session-host/tool-process-groups/` (pid from Node's `child_process` diagnostics channel inside an AsyncLocalStorage scope; Bun publishes no such channel, so those tests are Node-only), and the next Host kills the recorded groups after taking ownership and before the cutover, judged by `ps` start time. Besides bash calls, the owning Host records the groups of detached Effect ChildProcess commands (`platform/process-group-spawns.ts`) and stdio MCP servers. The next Host kills a recorded group only while its leader is the recorded process by start time, and leaves a leaderless group alone, since a reused id's double-fork looks the same. node-pty children are not recorded.
- `stopMcpProcessGroup` checks a stdio server's group with `kill(-pgid, 0)` every 20 ms after SIGTERM and ends its record once the group is gone, sending SIGKILL only at the 2 s grace: on Linux an exited but unreaped child (init reaps the server's children) still counts as a group member, so `close()` resolving does not mean the group is gone. `close()` resolves only once the group is gone and its record has ended, so closing or replacing a stdio connection can wait up to 2 s (`GROUP_KILL_GRACE_MS`) for a group that ignores SIGTERM.

## The standalone Host service (PR 3a, ADR 0095)

The Linux Host tarball build, floor check and smoke (PR 3b) live in [`standalone-host-tarball`](standalone-host-tarball.md).

- `openwaggle host run` (standalone only) loads `host-main.js` through `cli-boot.js` with `--openwaggle-host-service`; the Host then holds the idle-neutral liveness kind `'service'` and never idles out. A Host launched on Node (`sessionHostLaunchCommand({onNode})`, decided by `runsOnElectron()`) runs `node --expose-gc host-boot.js` without `ELECTRON_RUN_AS_NODE`. Under systemd the agent's PATH is the unit's, so 3c's unit must set it; the Host on Node configures the Session embedding model in `runSessionHost` (#694): it downloads into `userData/models/session-embedding/<revision>` and looks for a bundled copy, like installed docs, beside `app/` (`dirname(appRoot)`), so 3b's tarball puts resources there.
- `openwaggle host run` exits `SERVICE_HOST_PROFILE_OWNED_EXIT_CODE` (75, EX_TEMPFAIL) when another Host owns the profile, so the 3c unit's `Restart=on-failure` (with a `RestartSec`) retries; a Host launched on demand still exits 0.
- Repository identity (`src/shared/utils/repository-identity.ts`, `-host.ts`; `src/main/adapters/git/repository-identity.ts`): the `origin` remote as `host[:port]/path`. Scheme, user, default port and one `.git` are dropped and path case is kept; URL paths stay encoded for `%2F %5C %3F %23 %25`, and SCP paths escape the same characters. An SCP-like address splits at its first colon as Git does (`x:y@github.com:o/r` is host `x`). An SSH home path keeps `~login@host`, except on github.com, gitlab.com, bitbucket.org and codeberg.org. These give `local` (the common git dir, matching only on the same Environment): no `origin`, a local or helper URL, a query or fragment, a space at either end, a home path with no login, a per-machine host (localhost, a single label, `.localhost .local .test .invalid .example .internal .lan .localdomain .home.arpa .corp .home .intranet .private .mail`), or a non-global address (loopback, private, CGNAT, link-local, benchmarking, multicast, reserved, or IPv6 holding IPv4). Compare only with `sameRepository`. `rev-parse` returns null only for Git's not-a-repository answer and rejects other failures. Known limit: a dotted ssh_config alias (`github.com-work`) still gets an identity.
