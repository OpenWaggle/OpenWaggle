# MEMORY.md

Durable OpenWaggle project memory. Keep this compact and technical. Do not add personal/cross-repo agent preferences here.

This file is an index. Read it, then load only the topic files under `.agents/memory/` whose
trigger matches the task. Each topic file opens with a summary of what it covers and when to
load it. Do not load every topic.

## Topics

Each line names a topic file and when to load it:

- [`architecture-and-conventions`](.agents/memory/architecture-and-conventions.md): before any non-trivial change: process boundaries, where Pi SDK imports live, dirty-tree rule.
- [`pi-runtime`](.agents/memory/pi-runtime.md): touching `src/main/adapters/pi/`, `packages/pi-*`, Pi upgrades, Pi extensions, Pi session files or tool schemas.
- [`web-search`](.agents/memory/web-search.md): touching web search: the `@openwaggle/web-access` fork, its pin and bundling, `src/main/adapters/pi/web-access/`, Settings > Web search and its keys, search limits, or web tool rows.
- [`compaction`](.agents/memory/compaction.md): touching compaction (automatic, manual `/compact`, native checkpoints) or the context meter.
- [`providers-and-models`](.agents/memory/providers-and-models.md): touching provider auth, model selection, thinking levels or provider credentials.
- [`mcp`](.agents/memory/mcp.md): touching `src/main/adapters/mcp/`, MCP config, OAuth, approval or the MCP pool.
- [`remote-access`](.agents/memory/remote-access.md): planning or building the standalone Session Host, Environments, pairing, Routes, the Network Session transport, the browser client or OpenWaggle Portal; what PR 1 moved into the Host, and the PR 2 ledger of Electron calls Host code still makes.
- [`standalone-host-tarball`](.agents/memory/standalone-host-tarball.md): touching the standalone Linux Host tarball builder, its closure, docs and resources checks, the isolated tarball smoke and exact Build channel checks, `packagedResourcesDirectory`, or the Host tarball CI/release jobs.
- [`session-host`](.agents/memory/session-host.md): touching `src/main/session-host/`, the Local Session protocol, Host database, connections or Host performance.
- [`sessions`](.agents/memory/sessions.md): touching Session Control, Follow-ups, steering, Run lifecycle, fork/clone, titles, notifications, archiving/deleting a Session with its Hive, or Chats and their Workers (ADR 0076).
- [`session-search-and-discovery`](.agents/memory/session-search-and-discovery.md): touching Session search, FTS/semantic discovery, archived-items search or Pi session discovery.
- [`hive`](.agents/memory/hive.md): touching the `hive` tool, Workers, Delegations, Agent definitions or the Hive panel.
- [`hive-wake`](.agents/memory/hive-wake.md): touching how an idle parent is woken for Worker updates or reports, Worker settlement or report delivery.
- [`hive-delegation-revisions`](.agents/memory/hive-delegation-revisions.md): touching how a revision request, reopen or task change reaches the Worker (#454).
- [`scheduled-tasks`](.agents/memory/scheduled-tasks.md): touching Heartbeats, Launch schedules or `openwaggle schedules`.
- [`licensing`](.agents/memory/licensing.md): before changing license fields, publishing packages, accepting code PRs, adding a package, answering licensing questions, or editing `main`'s ruleset and `CODEOWNERS`: the MIT/GPL-3.0 split, the CLA, the trademark notice, and the merge gate (ADR 0067).
- [`access-and-authorization`](.agents/memory/access-and-authorization.md): touching authorization modes, grants, approvals, caller ceilings or catalog-wide reach.
- [`cli`](.agents/memory/cli.md): touching the `openwaggle` CLI, CLI profiles and credentials, or CLI exit and error kinds.
- [`renderer-transcript`](.agents/memory/renderer-transcript.md): touching `features/chat` transcript rows, scrolling, streaming render or edit/fork points.
- [`renderer`](.agents/memory/renderer.md): touching `src/renderer/src/` outside the transcript: composer, sidebar, Summary, focus, shortcuts, React Compiler.
- [`composer`](.agents/memory/composer.md): touching `features/composer`: the Lexical editor, slash commands and skills, the Follow-up queue dock and its edits, attachment intake (progress chips, caret return), or voice input and its model download.
- [`menus-and-popovers`](.agents/memory/menus-and-popovers.md): touching a menu or popover: `Popover`, `useClickOutside`, `useMenuKeyboard`, top-layer panels, or a press outside one.
- [`workspace-files-and-syntax`](.agents/memory/workspace-files-and-syntax.md): touching the file panel, Focused file edit, Pierre diffs, Shiki/syntax workers or themes.
- [`git-and-worktrees`](.agents/memory/git-and-worktrees.md): touching Git operations, managed worktrees, worktree removal, source control or change requests.
- [`changes-panel-diff`](.agents/memory/changes-panel-diff.md): touching the Changes panel's diffs, Status counts, untracked files, the clean-filter retry, or diff-panel rows, cards and notes.
- [`project-actions`](.agents/memory/project-actions.md): touching Project Actions, Setup/cleanup preparation, action bindings or action output.
- [`terminals-and-browser-preview`](.agents/memory/terminals-and-browser-preview.md): touching Session-bound terminals, node-pty/xterm, or the Session-owned Browser preview.
- [`extensions`](.agents/memory/extensions.md): touching extension discovery or lifecycle.
- [`session-resources`](.agents/memory/session-resources.md): touching Session resources, captured images, the resource protocol or extension resource contributions.
- [`session-pop-out`](.agents/memory/session-pop-out.md): touching the Session pop-out (ADR 0082): the second window and its role, `PopOutShell`, the pop-out's guards, the draft handover, the held close or window types per platform, or anything that assumes one window.
- [`electron-shell`](.agents/memory/electron-shell.md): touching Electron main-process startup, the desktop shell ports and Electron adapters, packaging, native addons, hidden QA, visualizations or `bun run dev:debug`.
- [`persistence-and-migrations`](.agents/memory/persistence-and-migrations.md): adding a migration or touching SQLite schemas, settings keys or `src/main/services/database-*`.
- [`release-and-ci`](.agents/memory/release-and-ci.md): touching `.github/workflows/`, release scripts, signing, updater artifacts or the commit policy.
- [`ci-reliability`](.agents/memory/ci-reliability.md): a nightly, release or CI run is red or slow, or before changing a runner, a cache, a required check or the `main` ruleset: measured failure causes, flaky tests and timings.
- [`tooling`](.agents/memory/tooling.md): touching lint, format, TypeScript config, dependencies, repository standards or scripts.
- [`testing`](.agents/memory/testing.md): writing or debugging tests: tiers, timeouts, fixtures, temp files, component tests.
- [`main-bundle`](.agents/memory/main-bundle.md): the main bundle: lazy modules (`scripts/vite/main-lazy-modules.ts`), Pi import stand-ins, `check:main-bundle`, the bundle smoke, a large main-process dependency.
- [`host-memory`](.agents/memory/host-memory.md): reading a Session's nodes, messages or Pi entries in the Host, touching the Pi session-file patch, or diagnosing Host memory.
- [`performance`](.agents/memory/performance.md): measuring or budgeting performance: first-turn prefix, startup, benchmarks, probes.
- [`website-and-docs`](.agents/memory/website-and-docs.md): touching `website/`, docs routing, screenshots, diagrams, schemas or SEO.
- [`telemetry`](.agents/memory/telemetry.md): touching usage statistics, Sentry error reports, provider attribution or Usage & Cost.
- [`product-and-ux`](.agents/memory/product-and-ux.md): making product or UX decisions: Summary default, sidebar sections and pages (ADR 0093), naming Pi, Waggle scope.
- [`windows`](.agents/memory/windows.md): touching how a process starts on Windows (agent bash through Git Bash, `cmd.exe` lines, package runners) or Windows startup paths.
- [`memory-feature`](.agents/memory/memory-feature.md): touching the Memory feature (#622): Notes, the Memory provider port, Comb, `save_note`, or a Run's opening notes.
- [`archive`](.agents/memory/archive.md): never by default; only for history of removed code paths.

## Adding memory

- Add a finding to the topic file it belongs to, under a heading that names it. Do not add
  findings to this index.
- Add a topic only when no existing one fits: create `.agents/memory/<topic>.md` with a
  title and a 3-6 line summary (what it covers, when to load it), and add one line here.
- When an entry describes code that has been removed, move it to `archive.md` instead of
  deleting it.
- `bun run check:repository-standards` caps this index at 2,000 o200k tokens and each topic file
  at 12,000. Split a topic that reaches its cap instead of trimming facts.
