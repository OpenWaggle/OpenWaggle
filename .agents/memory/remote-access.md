# Remote access

The plan for reaching OpenWaggle on other computers (ADR 0079, ADR 0080, ADR 0081, December
2026): the standalone Session Host, Environments, pairing, Routes, the Network Session transport,
the browser client and OpenWaggle Portal, with the facts about today's code that shaped it.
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
  environment mode" is now Workspace kind in the glossary; the code, UI and docs still say
  environment mode until the rename lands.
- Portal is closed source and lives outside this repository. Do not add its server code here.
- Stage 1 includes a server form of the install command; stage 2 adds setup from the desktop app
  over SSH. A standalone Host never updates itself unless the person opts in.
- The standalone build is Linux only: x64 supported, ARM64 a preview outside the Compatibility
  promise. The installer never installs the Host as root unless a flag says so. With no app
  connected the Host starts the installed app briefly to show a Desktop notification.
- The rule for what moves: anything acting on the computer where the work lives runs in the Host;
  anything acting on the client's window or desktop stays. The audit of the 179 GUI-main handlers
  (68 move, 14 split, 87 stay, 10 deferred to stage 2) is attached to issue #597's work. Git moves
  as one unit because its mutation lock is per process. Agents keep driving the app's visible
  tab when the app is connected locally and use the Host's headless browser otherwise.
- PR 1 is built on `ow/remote-access-host-owns-machine-work` in eight packages (A foundation with
  Session protocol revision 34, B terminals, C git, D workspace files, E sign-in and keys, F
  attachments, G config reads, H the Workspace kind rename), each on its own branch and merged
  back by an integrator. Issue #597 tracks it.
- Terminals outlive an app crash for 10 minutes and close at once on a clean quit. The paused
  notice covers terminals only after an unclean Host stop and blocks only archive, delete and
  worktree removal for the affected Sessions (ADR 0079).
- No dependency for it has been approved.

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

## Machine work runs on its own connection, lanes and streams (revision 34, ADR 0079)

- Revision 34 is the only supported revision: a revision-33 client gets `incompatible_protocol`, and a revision-34 client that meets a revision-33 Host gets `host_upgrade_pending` and waits for it to drain (`local-session-machine-host-update.integration.test.ts`). Its channels live per area in `src/shared/types/host-ui-machine-channels/<area>.ts`; `revision-34.ts` folds them into `HOST_UI_REVISION_34_*` and `MACHINE_V1_*`, and the revision mapping and read-only union already take them in. An area adds lines to its own file and routes them in `src/main/application/host-ui-<area>-dispatcher.ts`, never in the shared lists.
- `machine` frames run in `LocalSessionMachineLanes`, not in the connection's read loop: one lane in order, lanes side by side, at most 256 lanes and 64 queued frames per lane, else `machine_lane_backpressure` (retryable) with the connection kept. The wire accepts any bounded channel name; `dispatchHostMachineRequest` refuses an unknown one and every caller but the unscoped `gui:local-user`.
- At most 8 machine frames sit in the connection's writer at once (`MachineOutbox`), since the writer closes a connection with 16 waiting. Error frames go bounded at 64 KiB.
- Machine streams (`connection.openStream`) write bounded 1 MiB frames inside the 256 MB outbound budget and share an 8 MiB credit per connection. The client returns it with `stream-ack { kind: 'received', through }` once per stream per turn. Without credit a paused reader let the Host queue a whole 64 MiB burst in memory, outside the budget; the stream budget test fails then.
- The window's machine connection (`gui-machine-connection.ts`, module API in `gui-machine-client.ts`) opens on first use, rereads the endpoint before each attach, and reconnects with the event pump's backoff. `onGuiMachineReconnected` runs on every reconnect after the first connect, because the Host drops every stream of the old connection.
- Sessionless `client-request`, `provider-sign-in-status` and `git-operation-progress` never reach the renderer's Host event stream: `session-host-sessionless-relay.ts` handles them in GUI main. A `client-request` is opened once per request id (the hub replays on resubscribe) and never after `expiresAt`. `requestClientAction` publishes nothing when no desktop app holds the unscoped subscription, so a later attach never opens a stale page.
