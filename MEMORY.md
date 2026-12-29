# MEMORY.md

Durable OpenWaggle project memory (technical only). Load only matching `.agents/memory/<topic>.md` files.

## Topics

- [`architecture-and-conventions`](.agents/memory/architecture-and-conventions.md): before any non-trivial change: process boundaries, Pi SDK imports, dirty-tree rule.
- [`pi-runtime`](.agents/memory/pi-runtime.md): touching `src/main/adapters/pi/`, `packages/pi-*`, Pi upgrades, Pi extensions, Pi session files or tool schemas.
- [`web-search`](.agents/memory/web-search.md): touching web search: the `@openwaggle/web-access` fork and its pin, `src/main/adapters/pi/web-access/`, Settings > Web search, search limits, or web tool rows.
- [`compaction`](.agents/memory/compaction.md): touching compaction (automatic, manual `/compact`, native checkpoints) or the context meter.
- [`providers-and-models`](.agents/memory/providers-and-models.md): touching provider auth, model selection, thinking levels or provider credentials.
- [`mcp`](.agents/memory/mcp.md): touching `src/main/adapters/mcp/`, MCP config, OAuth, approval or the MCP pool.
- [`remote-access`](.agents/memory/remote-access.md): the standalone Session Host, Environments, pairing, Routes, Network Sessions, browser client, Portal.
- [`standalone-host-tarball`](.agents/memory/standalone-host-tarball.md): the Linux Host tarball build and smoke.
- [`session-host`](.agents/memory/session-host.md): `src/main/session-host/`, Local Session protocol, Host database, connections, performance.
- [`host-event-subscribers`](.agents/memory/host-event-subscribers.md): Host background event subscribers, filtering, cursor replay and canonical resync.
- [`sessions`](.agents/memory/sessions.md): touching Session Control, Follow-ups, steering, Run lifecycle, fork/clone, titles, notifications, or Chats and their Workers (ADR 0076).
- [`session-removal`](.agents/memory/session-removal.md): archiving, deleting or replacing a Session (its Hive: `sessions`).
- [`session-search-and-discovery`](.agents/memory/session-search-and-discovery.md): touching Session search, FTS/semantic discovery, archived-items search or Pi session discovery.
- [`hive`](.agents/memory/hive.md): touching the `hive` tool, Workers, Delegations, Agent definitions or the Hive panel.
- [`hive-wake`](.agents/memory/hive-wake.md): touching how an idle parent is woken for Worker updates or reports, Worker settlement or report delivery.
- [`hive-delegation-revisions`](.agents/memory/hive-delegation-revisions.md): touching how a revision request, reopen or task change reaches the Worker (#454).
- [`scheduled-tasks`](.agents/memory/scheduled-tasks.md): touching Heartbeats, Launch schedules or `openwaggle schedules`.
- [`licensing`](.agents/memory/licensing.md): before changing license fields, publishing or adding a package, accepting code PRs, or editing `main`'s ruleset and `CODEOWNERS` (ADR 0067).
- [`access-and-authorization`](.agents/memory/access-and-authorization.md): touching authorization modes, grants, approvals, caller ceilings or catalog-wide reach.
- [`cli`](.agents/memory/cli.md): touching the `openwaggle` CLI, CLI profiles and credentials, or CLI exit and error kinds.
- [`renderer-transcript`](.agents/memory/renderer-transcript.md): `features/chat` rows, scrolling, streaming render, edit/fork points.
- [`renderer-prompt-rail`](.agents/memory/renderer-prompt-rail.md): prompt rail (ADR 0075), chunk isolation, navigation.
- [`renderer`](.agents/memory/renderer.md): touching `src/renderer/src/` outside the transcript: sidebar, Summary, focus, shortcuts, React Compiler.
- [`session-tree`](.agents/memory/session-tree.md): touching `features/session-tree`.
- [`composer`](.agents/memory/composer.md): touching `features/composer`: the Lexical editor, slash commands, the Follow-up queue dock, attachments or voice input.
- [`menus-and-popovers`](.agents/memory/menus-and-popovers.md): menu, popover, tooltip (`title`), top-layer panel or anchored row (`useRowFocusKept`).
- [`workspace-files-and-syntax`](.agents/memory/workspace-files-and-syntax.md): touching the file panel, Focused file edit, Pierre diffs, Shiki/syntax workers or themes.
- [`parallel-waggle-host`](.agents/memory/parallel-waggle-host.md): Parallel Waggle Host.
- [`parallel-waggle-renderer`](.agents/memory/parallel-waggle-renderer.md): Parallel Waggle Overview.
- [`git-and-worktrees`](.agents/memory/git-and-worktrees.md): Git operations, managed worktrees, handoff.
- [`source-control`](.agents/memory/source-control.md): Provider credentials, change-request service/drivers, `pull_request_*`, watch, chunk-order guard.
- [`change-request-detail`](.agents/memory/change-request-detail.md): Pull requests detail (`features/change-request-detail`), writes, Code tab, inspector menu, QA.
- [`settings-worktrees`](.agents/memory/settings-worktrees.md): Settings > Worktrees inventory, space cache/warmer, Automatic removal.
- [`changes-panel-diff`](.agents/memory/changes-panel-diff.md): Changes panel diffs, Status counts, untracked files, clean-filter retry, diff notes.
- [`project-actions`](.agents/memory/project-actions.md): Project Actions, Setup/cleanup preparation, bindings, output.
- [`terminals-and-browser-preview`](.agents/memory/terminals-and-browser-preview.md): touching Session-bound terminals, node-pty/xterm, or the Session-owned Browser preview.
- [`extensions`](.agents/memory/extensions.md): touching extension discovery or lifecycle.
- [`session-resources`](.agents/memory/session-resources.md): touching Session resources, captured images, the resource protocol or extension resource contributions.
- [`session-pop-out`](.agents/memory/session-pop-out.md): touching the Session pop-out (ADR 0082): the second window, `PopOutShell`, the draft handover, the held close, or anything that assumes one window.
- [`visualization-check`](.agents/memory/visualization-check.md): the Host's Visualization check and fix (ADR 0111).
- [`electron-shell`](.agents/memory/electron-shell.md): touching Electron main-process startup, the desktop shell ports and Electron adapters, packaging, native addons, hidden QA, visualizations or `bun run dev:debug`.
- [`persistence-and-migrations`](.agents/memory/persistence-and-migrations.md): adding a migration or touching SQLite schemas, settings keys or `src/main/services/database-*`.
- [`release-and-ci`](.agents/memory/release-and-ci.md): touching `.github/workflows/`, release scripts, signing, updater artifacts or the commit policy.
- [`ci-reliability`](.agents/memory/ci-reliability.md): a nightly, release or CI run is red or slow, or before changing a runner, cache, required check or the `main` ruleset: failure causes, flaky tests.
- [`tooling`](.agents/memory/tooling.md): touching lint, format, TypeScript config, dependencies, repository standards or scripts.
- [`testing`](.agents/memory/testing.md): writing or debugging tests: tiers, timeouts, fixtures, temp files, component tests.
- [`main-bundle`](.agents/memory/main-bundle.md): main bundle: lazy modules (`scripts/vite/main-lazy-modules.ts`), Pi stand-ins, `check:main-bundle`, bundle smoke.
- [`host-memory`](.agents/memory/host-memory.md): reading a Session's nodes, messages or Pi entries in the Host, touching the Pi session-file patch, or diagnosing Host memory.
- [`performance`](.agents/memory/performance.md): measuring or budgeting performance: first-turn prefix, startup, benchmarks, probes.
- [`website-and-docs`](.agents/memory/website-and-docs.md): touching `website/`, docs routing, screenshots, diagrams, schemas or SEO.
- [`telemetry`](.agents/memory/telemetry.md): touching usage statistics, Sentry reports, provider attribution or Usage & Cost.
- [`product-and-ux`](.agents/memory/product-and-ux.md): making product or UX decisions: Summary default, sidebar sections and pages (ADR 0093), naming Pi, Waggle scope.
- [`windows`](.agents/memory/windows.md): touching Windows process startup (agent bash through Git Bash, `cmd.exe` lines, package runners) or startup paths.
- [`memory-feature`](.agents/memory/memory-feature.md): touching Memory (#622): Notes, the provider port, Comb, `save_note`, or a Run's opening notes.
- [`archive`](.agents/memory/archive.md): never by default; only for history of removed code paths.

## Adding memory

- Add findings under a heading in the matching topic, never here.
- New topic: add `.agents/memory/<topic>.md` and one index line.
- Move removed-code notes to `archive.md`.
- Caps: 2,000 o200k tokens here, 12,000 per topic; split instead of trimming facts.
