# System Architecture

OpenWaggle is an Electron desktop agent with a Pi-native runtime core and a SQLite session projection.

## Main Process and Session Host

Two processes run the `src/main/` code. The Session Host owns runtime execution, persistence, provider configuration, provider sign-in and API keys, and the work that touches the computer: Git and source control, workspace files, terminals and attachments (ADR 0030, [ADR 0079](adr/0079-the-session-host-becomes-a-standalone-program-that-owns-machine-work.md)). The desktop app's main process owns windows, menus, native dialogs, the updater and IPC. It relays each Host-backed IPC channel to the Host and keeps only the part that needs a window, such as a confirmation dialog or opening a sign-in page.

Layering follows the hexagonal model:

- `src/main/domain/` contains pure business logic.
- `src/main/ports/` defines Effect service ports such as `AgentKernelService`, `SessionRepository`, `SessionProjectionRepository`, `SessionTreePreferencesService`, `ProviderService`, `ProviderAuthService`, `ProviderOAuthService`, `ProviderProbeService`, and `WagglePresetsRepository`.
- `src/main/adapters/` implements ports. OpenWaggle desktop app Pi SDK imports are confined to `src/main/adapters/pi/`; dedicated Pi packages under `packages/pi-*` may import Pi SDKs internally.
- `src/main/application/` orchestrates runs through ports.
- `src/main/ipc/` handles Electron IPC and emits transport events.
- `src/main/store/` contains SQLite implementations behind adapters.

## Renderer

The renderer is React 19 + TanStack Router/Query + Zustand + Tailwind. It does not consume vendor runtime objects. It receives `AgentTransportEvent` over IPC and reduces those into `UIMessage` state for transcript rendering.

Renderer organization is feature-first:

- `src/renderer/src/routes/` owns TanStack Router route files and route-only surfaces.
- `src/renderer/src/features/` owns product features, including components, hooks, state, constants, commands, model types, pure logic, and colocated tests.
- `src/renderer/src/shared/` owns reusable renderer primitives with no product-domain ownership.
- `src/renderer/src/shell/` owns app-frame composition around routes and features.

Detailed renderer rules live in `docs/renderer-architecture.md`.

## IPC

`src/shared/types/ipc.ts` is the single contract for invoke/send/event channels. Runtime streaming uses OpenWaggle-owned `AgentTransportEvent`.

Session-tree and branch navigation use typed IPC channels such as `sessions:get-workspace`, `sessions:navigate-tree`, `sessions:rename-branch`, `sessions:archive-branch`, `sessions:restore-branch`, `sessions:update-tree-ui-state`, `pi-settings:get-tree-filter-mode`, `pi-settings:set-tree-filter-mode`, and `pi-settings:get-branch-summary-skip-prompt`.

## Git Working Tree

Diff-panel Git mutations cross typed preload and IPC channels to the desktop main process, which relays them to the Session Host. The Host runs Git with argument arrays, never interpolated shell commands, under one mutation lock per repository ([ADR 0079](adr/0079-the-session-host-becomes-a-standalone-program-that-owns-machine-work.md)). The lock orders the Host's own mutations in memory, and is also a file, `openwaggle-mutation.lock` in the repository's common Git directory, that names the process holding it: a second Session Host with the same repository open (each installation and profile has its own, ADR 0030) waits for it as long as its own Git may run (five minutes for a local mutation, fifteen for a commit or a Workspace handoff, twenty for a stacked action), then answers its ordinary refusal with a sentence that names the other process. The wait also ends, with that refusal, as soon as the Host begins to drain. A linked worktree's `.git` file or `commondir` that cannot be read for the moment is read again for as long and then refused in the same way, so its mutation never runs under another lock than the repository's. A lock whose process is gone is taken over, and the Host logs a warning for it; it logs one too when the lock file cannot be made and the mutation runs without it, and when a finished mutation's lock file cannot be removed, which never changes the mutation's outcome: the Host then tries for that file again for a minute, unless it drains. `Stage all` stages every modified, deleted, and untracked path in the repository, even when the selected project path is a repository subdirectory; when the person's Git settings set `status.showUntrackedFiles` to `no`, it stages tracked changes only. `Revert all` needs an existing `HEAD` and two steps. The Host returns a candidate with a fingerprint of the tree, the desktop main process shows the native confirmation, and the Host reverts only if the tree still has that fingerprint. It then restores tracked and staged changes to `HEAD` and permanently removes untracked files and directories across the repository, unless the person's Git settings set `status.showUntrackedFiles` to `no`: then untracked files are kept, and one that restoring `HEAD` would delete stops the revert. Ignored files and nested Git repositories are retained. Before mutation, the Host refuses the operation without changing files when a retained or otherwise untracked path obstructs restoring a tracked `HEAD` path. A cleanup failure after tracked restoration is reported as a partial revert so the renderer can warn the user and refresh status and diff state.

## Sessions

Pi sessions and OpenWaggle sessions are projected into:

- `sessions`
- `session_nodes`
- `session_branches`
- `session_branch_state`
- `session_tree_ui_state`

Session trees, branches, Waggle metadata, and future-mode state are explicit projection data over the Pi session graph.

## One SQLite library

OpenWaggle opens its own SQLite files with better-sqlite3 only (#371). That covers the Session Host database and its cutover staging, legacy and recovery copies, the ownership lock files, and the test and benchmark code that runs Host modules. The Host's runtime connection goes through its `effect/sql` client (`src/main/services/sqlite-client.ts`, on better-sqlite3), and every other connection to these files goes through `openHostSqliteDatabase` (`src/main/session-host/host-sqlite-database.ts`). Code that needs the live database inside the Host, such as the upgrade-blocker check in the handshake and `host stop`, uses the Host's existing connection through the app runtime and does not open a second one.

The rule exists because each SQLite library carries its own copy of SQLite. POSIX advisory locks belong to the process, not to a connection, and one copy does not track the other copy's locks. When one copy closes its file descriptor, it drops the other copy's locks on that file, and another process can then write at the same time ([How To Corrupt An SQLite Database File, section 2.2.1](https://www.sqlite.org/howtocorrupt.html#_multiple_copies_of_sqlite_linked_into_the_same_application)). `host-sqlite-database.integration.test.ts` checks that a second connection in the Host's process leaves the Host's write lock held. With a `node:sqlite` reader, that lock was released.

Node and Electron always ship `node:sqlite`, and dependencies such as undici load it for feature detection. That is safe: the hazard needs two copies with the same file open. `bun run check:repository-standards` rejects `node:sqlite` and other SQLite libraries anywhere under `src/`, `scripts/` and `packages/`, Worker source strings included. The only exception is `src/main/browser-import/`, which reads the browsers' own cookie and profile databases and never opens OpenWaggle's files. Effect 4's `@effect/sql-sqlite-node` runs on `node:sqlite`, so OpenWaggle does not use it: `sqlite-client.ts` ports the Effect 3 driver's behaviour onto better-sqlite3, and `sqlite-client.unit.test.ts` holds the outcomes recorded from that driver. `host-sqlite-database.unit.test.ts` checks that the client and `openHostSqliteDatabase` load the same better-sqlite3 build.

## Waggle Presets

Waggle presets are resolved through `WagglePresetsRepository`, which the Session Host runs. Built-in presets are bundled in the adapter, presets come from four `waggle.json` files (`~/.pi/agent/`, `~/.openwaggle/`, `<project>/.pi/` and `<project>/.openwaggle/`, ADR 0103), with the legacy `waggle-presets.json` of a folder read only while that folder's `waggle.json` has no `sequential` section. The project overrides the user and `.openwaggle` overrides `.pi` for the same id. The app writes only the `.openwaggle` files, and `@openwaggle/pi-waggle` reads them too (its own `.pi` files win in `pi`).

## Waggle

Waggle uses the same session projection as standard mode. The target architecture splits portable policy into `@openwaggle/waggle-core` and Pi-specific execution into `@openwaggle/pi-waggle`; see `docs/adr/0004-split-portable-waggle-core-from-pi-adapter.md`. Runtime mode state and turn attribution should come from Pi session entries/messages and be projected into OpenWaggle metadata, not encoded as synthetic transcript tool calls.

## Providers

Pi is the source of truth for provider, model, and auth metadata. The Pi adapter exposes that metadata through OpenWaggle-owned ports and IPC DTOs so renderer code can curate the model picker.

## Standards And Skills

Pi's resource loader is the runtime source of truth for skills and context files. OpenWaggle injects project resource roots in `.openwaggle > .pi > .agents` order for skills, extensions, prompts, and themes, then strips those implicit roots when Pi persists project settings. OpenWaggle catalog toggles apply to `.openwaggle/skills` and root `.agents/skills`; Pi-native discovery still governs Pi-owned/global resources.

## MCP

OpenWaggle has no MCP client of its own (ADR 0051). Every Pi session it creates loads Pi's built-in MCP, codemode, and tool-search extensions, and OpenWaggle supplies their plug-in points: configuration read from `~/.pi/agent/mcp.json`, `~/.openwaggle/mcp.json`, project `.mcp.json`, `.pi/mcp.json`, and `.openwaggle/mcp.json`, with vault secrets resolved; transports leased from a per-Session connection pool in the Session Host (the MCP transport layer, which adds sampling, elicitation, roots, and MCP App resources); vault-first OAuth state; and a companion Pi extension for approval and MCP App descriptors. There is no trust layer: adding a project is the only trust decision. Main-process code reaches MCP through the `McpConfigurationService`, `McpServerRuntimeService`, `McpAppRuntimeService`, `McpImportService`, `McpRegistryService`, and `McpSecretVaultService` ports. See `docs/mcp-runtime.md`.

## OpenWaggle Extensions

OpenWaggle extension packages are first-class product packages that can contribute desktop UI/behavior and optionally include Pi runtime resources. Pi runtime resources still execute through Pi semantics and adapter boundaries; OpenWaggle-owned desktop contributions execute through the public Extension SDK/API and brokered capabilities.

Visual desktop contributions follow ADR-0006: manifests model contribution surface, contribution runtime, and execution placement. The default visual runtime is a framework-neutral federated module exporting `mount(context)` into an OpenWaggle-owned contribution container. Extension code must not import renderer internals, writable OpenWaggle stores, Pi SDK internals, or Electron app internals as a supported integration path.

## Security

Electron security remains fail-closed: no renderer Node integration, context isolation on, sandbox on, strict CSP, and IPC through the preload bridge only.
