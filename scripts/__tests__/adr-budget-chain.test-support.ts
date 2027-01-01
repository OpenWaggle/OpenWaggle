import { readFileSync } from 'node:fs'
import path from 'node:path'
import { BUDGET_STEPS_WITH_REVIEW_DIFF } from './adr-budget-chain-review-diff.test-support.ts'

/** The budget chain of the newest ADRs of `adr-0089-facts`: its ADRs and the changes between them. */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
export const STARTUP_ENTRIES = ['gui', 'session-host', 'hive', 'run', 'mcp']
const startupEntrySteps = (from: number, to: number) =>
  STARTUP_ENTRIES.map((entry) => ({ name: `main.startup.${entry}.bytes`, from, to }))

/** ADRs that change the budgets after the changes above: a budget one changes starts from there. */
export const FINAL_ADRS = [
  'docs/adr/0100-parallel-waggle-is-a-host-owned-group-of-peer-root-sessions.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/** ADRs that change the budgets after the final ones: a budget one changes starts from there. */
export const ADRS_AFTER_FINAL = [
  'docs/adr/0101-a-change-request-watch-wakes-an-idle-session-and-the-agents-pull-request-tools-write-under-its-access-mode.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/**
 * Budget changes after those ADRs, in order: each starts from where the ADRs left it, and the
 * last change is the budget's value now. A later note in ADR 0097 restates the #693 main bundle
 * changes in prose, which no test parses; these entries are their checked record.
 */
export const CHANGES_AFTER_ADRS_AFTER_FINAL: readonly { name: string; from: number; to: number }[] =
  [
    // highlight.js's core and Pi's 21 eager languages move into the lazy languages module, and 26
    // small Memory and extension Host modules fold into their neighbours (#693, noted in ADR 0097).
    ...startupEntrySteps(10_158_080, 10_092_544),
    { name: 'main.startup.host-node.bytes', from: 9_764_864, to: 9_633_792 },
    { name: 'main.startup.cli-node.bytes', from: 9_437_184, to: 9_371_648 },
    { name: 'main.startup.modules', from: 5_328, to: 5_296 },
    { name: 'main.startup.package-modules', from: 1_920, to: 1_904 },
  ]
/**
 * ADRs that change the budgets after those changes: a budget one changes starts from the value the
 * changes left it at, and the last change is the budget's value now.
 */
export const ADRS_AFTER_CHANGES_AFTER_FINAL = [
  'docs/adr/0103-waggle-settings-live-in-one-waggle-json-per-scope.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
/**
 * Budget changes after the newest ADRs, in order: each starts from where those ADRs left it, and
 * the last change is the budget's value now.
 */
export const CHANGES_AFTER_NEWEST_ADRS: readonly { name: string; from: number; to: number }[] = [
  // The Hive worktree actions (#726) took the main bundle's startup past both budgets; #733
  // recorded what it measured: 5,299 modules and 10,094,442 bytes.
  ...startupEntrySteps(10_092_544, 10_158_080),
  { name: 'main.startup.modules', from: 5_296, to: 5_312 },
  // The server CLI commands leave their lazy module (server-cli-module.js, 49,052 bytes) for the
  // entries that route them, behind import() (#719, ADR 0095). Against main 8720a34e8, cli-main.js
  // holds their 41,152 bytes and measures 9,411,124, and index.js their 13 modules for its 2 gone:
  // 5,320 startup modules, where main measures 5,309. index.js still fits at 10,151,023 bytes.
  { name: 'main.lazy-modules.bytes', from: 11_730_944, to: 11_665_408 },
  { name: 'main.startup.cli-node.bytes', from: 9_371_648, to: 9_437_184 },
  { name: 'main.startup.modules', from: 5_312, to: 5_328 },
  // The standalone build's `openwaggle update` (#723, ADR 0095) is inlined into cli-main.js only,
  // behind an import() in node-command-entry.ts. Against main 05bc878d7, cli-main.js holds its
  // 40,945 bytes and measures 9,452,069 (main 9,411,124); index.js and host-main.js stay within
  // main's budgets, and so do the startup modules: 5,321 against main's 5,320, the one more being
  // release-versions.ts in index.js, split out of update-feed.ts so both updaters share it.
  { name: 'main.startup.cli-node.bytes', from: 9_437_184, to: 9_502_720 },
  // Parallel Waggle's operations (ADR 0106): the contract, the operation service, the Ask forks, the
  // waggle CLI, the MCP tool and the hive actions. Against main 8bb901846 the window's entry
  // measures 10,208,912 bytes (main 10,151,240), the Host's 9,730,654 (9,689,555), 5,348 startup
  // modules (5,321) and boot.js 26,696 bytes (26,602). The CLI's 9,493,131 bytes (main 9,452,069)
  // fit under the budget #723 raised, so main.startup.cli-node.bytes does not change here.
  ...startupEntrySteps(10_158_080, 10_223_616),
  { name: 'main.startup.host-node.bytes', from: 9_699_328, to: 9_764_864 },
  { name: 'main.startup.modules', from: 5_328, to: 5_360 },
  { name: 'main.boot.bytes', from: 26_624, to: 26_880 },
  // The Session side of the pull request work (#702 PR 3, noted in ADR 0101). The whole renderer
  // build grows by the new lazy screens (the change request inspector's tabs, the linked change
  // request surfaces), while the first load takes fewer requests: every linked change request
  // surface loads with the Session Summary's chunk, 20 small first-load modules share one chunk,
  // and the Lineups and Pairs menus' bodies load on their own, which also takes the chat surface
  // back under the step Ask other models (#737) had added.
  { name: 'renderer.assets.bytes', from: 20_119_552, to: 20_250_624 },
  { name: 'renderer.assets.files', from: 584, to: 568 },
  { name: 'renderer.chat-ready.requests', from: 143, to: 121 },
  { name: 'renderer.chat-ready.chunks', from: 137, to: 115 },
  { name: 'renderer.chat-surface.bytes', from: 884_736, to: 880_640 },
  // The metric counts the files `index.html` and the chat surface reference. The sidebar lockup is
  // now one element whose image a CSS rule picks per Appearance (#727, ADR 0105), so it left the
  // count; the window still fetches one lockup file.
  { name: 'renderer.chat-ready.requests', from: 121, to: 120 },
  // The Host-wide proxy's two preload methods, which read and save the Settings field (#728, noted
  // in ADR 0107).
  { name: 'preload.bytes', from: 27_904, to: 28_160 },
  // The proxy's own module, `network-proxy-module.js` (13,008 bytes), which loads only once a
  // proxy is set or Settings read it, and its Settings section in the renderer (#728, ADR 0107).
  { name: 'main.lazy-modules.bytes', from: 11_665_408, to: 11_730_944 },
  { name: 'renderer.assets.bytes', from: 20_250_624, to: 20_316_160 },
  // What the main bundle keeps of the proxy (#728, ADR 0107): the loader, the IPC handlers, the
  // ShellProxy port, the CLI warning, the MCP fetch's IPv6 literal check and the Run shell's
  // redactor check. Against main 36e94e87b the window's entry measures 10,224,310 bytes (main
  // 10,216,689) and 5,359 startup modules (5,349), which fit the module budget of 5,360.
  ...startupEntrySteps(10_223_616, 10_289_152),
  // The Appearance switch's window-process modules (#727, ADR 0105): the saved copy and its file,
  // the native theme's binding and adapter, and the default rule. Against main b386ef262 the
  // startup graph counts 5,364 modules (main 5,359), four over the budget; the bytes fit.
  { name: 'main.startup.modules', from: 5_360, to: 5_376 },
  // The Pull requests page (#702, ADR 0108), measured against main 9c00b6eb4.
  // Its Host side loads with the pull request tools' module on the first call: the page's reads,
  // writes and schemas, review drafts and their SQL, Work on this and the linked Sessions read
  // (about 42,000 bytes of new files), and the GitHub driver's images, commits and pinned diff
  // (about 8,500), with the shared comparison of a pinned diff. The modules measure 11,743,980
  // bytes (main 11,670,121), 13,036 over the budget; code the modules repeat comes to about 500
  // bytes, so nothing honest brings it back under.
  { name: 'main.lazy-modules.bytes', from: 11_730_944, to: 11_796_480 },
  // Six preload methods, one per channel of the page, each a `scopedInvoke` entry of 25 to 40
  // bytes: 28,203 bytes (main 27,949), 43 over the budget.
  { name: 'preload.bytes', from: 28_160, to: 28_416 },
  // The page and the detail are two screens that load on use: 24 files more (590, main 566) and
  // 258,711 bytes more (20,515,900, main 20,257,189), source maps included.
  { name: 'renderer.assets.bytes', from: 20_316_160, to: 20_578_304 },
  { name: 'renderer.assets.files', from: 568, to: 592 },
  // The query runtime with the router's query integration, ts-match, Zustand's middleware and the
  // Popover with its hooks are first-load-shared members, so the entry lost 2,334 bytes (232,013,
  // main 234,347) and chat ready asks for three files fewer. The first load as a whole fits its
  // budget unchanged: 2,030,922 of 2,031,616 bytes (main 2,029,953).
  { name: 'renderer.initial.entry.bytes', from: 234_496, to: 232_448 },
  { name: 'renderer.chat-ready.requests', from: 120, to: 117 },
  { name: 'renderer.chat-ready.chunks', from: 115, to: 112 },
  // The usage-limit pause's Try again now and automatic resume, the long-wait sentence and the 429
  // header log (#735). Main b9a5e99a8 had 746 bytes left under the CLI's budget: cli-main.js
  // measures 9,508,527 bytes, 5,807 over it. The window's and Host's entries stay under theirs.
  { name: 'main.startup.cli-node.bytes', from: 9_502_720, to: 9_568_256 },
  // A Memory provider refuses a write in its own words (ADR 0097): the SDK's recogniser of a refusal
  // (internal/memory-refusal.ts), which the Host and the contract suite share, is one module more.
  { name: 'main.startup.modules', from: 5_376, to: 5_392 },
  // TanStack Source and GitLab on the provider contract (#702 PR 5, ADR 0109), measured against
  // main b9a5e99a8. Startup counts 5,388 modules (main 5,376): the two driver modules' loaders with
  // their file names, the Source key migration, the provider registry and its credential and
  // sign-in helpers, the watch's live events and the push's config check. The lazy modules measure
  // 11,892,263 bytes (main 11,746,439), the two driver modules' own code: gitlab-module.js 90,944
  // bytes and tanstack-source-module.js 64,703. The startup bytes fit after part A's trims.
  { name: 'main.lazy-modules.bytes', from: 11_796_480, to: 11_927_552 },
  // The same change on main 2a5d0aaa1, after #758 used the room its trims had left. The Host's
  // entry measures 9,770,994 bytes (6,130 over), the window's first load 2,031,870 (254 over) and
  // the chat surface 881,206 (566 over). Main took the module step itself for #765 (above), and on
  // its d02357eca the CLI's entry measures 9,502,950, so #758's CLI budget stays.
  { name: 'main.startup.host-node.bytes', from: 9_764_864, to: 9_830_400 },
  { name: 'renderer.initial.bytes', from: 2_031_616, to: 2_039_808 },
  { name: 'renderer.chat-surface.bytes', from: 880_640, to: 884_736 },
  // Running single-line shell code blocks from settled assistant replies (#774): shell command
  // validation, AST-backed Markdown display-path preservation, Session terminal idle reuse, and
  // the Run action in MarkdownCodeBlock cross one 4 KiB chat-surface quantum (no new chunks or
  // chat-ready requests, and initial bundle bytes stay unchanged).
  { name: 'renderer.chat-surface.bytes', from: 884_736, to: 888_832 },
  // The 2026-12-28 dependency batch: Pi 1.12.0, Electron 45.8.2, TanStack Query and React Hotkeys,
  // Bun 1.5.0 and the transitive refresh. Several budgets fall (the renderer's first load and
  // chat surface, the main bundle's workers and boot files). The lazy web access and AWS SDK
  // modules grow, and shiki 4.7.0's 17 new languages add 20 lazy renderer assets.
  { name: 'main.lazy-modules.bytes', from: 11_927_552, to: 11_993_088 },
  { name: 'main.boot.bytes', from: 26_880, to: 26_624 },
  { name: 'main.workers.bytes', from: 152_576, to: 151_552 },
  { name: 'renderer.assets.bytes', from: 20_578_304, to: 21_430_272 },
  { name: 'renderer.assets.files', from: 592, to: 612 },
  { name: 'renderer.initial.entry.bytes', from: 232_448, to: 231_424 },
  { name: 'renderer.initial.bytes', from: 2_039_808, to: 2_015_232 },
  { name: 'renderer.chat-surface.bytes', from: 888_832, to: 868_352 },
  // The Session Host restart and the stale Host check (#707, ADR 0110) add about 18 KB to the
  // commands. They fit, and the steps of #735 and #702 go back, because no main bundle holds a copy
  // of Pi's model catalog for the usage statistics any more (41 KB each), the commands' bundle holds
  // no service only a Host starts, and neither it nor the Host's holds the window's relay to a Host.
  // cli-main.js measures 9,447,907 bytes, host-main.js 9,725,970 and index.js 10,271,070. One list of
  // the lazy modules' file names takes 20 modules off startup: 5,382, inside main's 5,392.
  { name: 'main.startup.cli-node.bytes', from: 9_568_256, to: 9_502_720 },
  { name: 'main.startup.host-node.bytes', from: 9_830_400, to: 9_764_864 },
  // Flush three-density sidebar session cards, right-side Display popover, Hover Inspector,
  // clickable Queen Worker drawer, and merged change-request cleanup (#777, ADR 0093 2026-12-27
  // amendment): deferring non-initial sidebar surfaces (HoverCard + Hover Inspector, Queen Worker
  // drawer, Display popover, merged cleanup banner/auto-archive, row dialogs, project actions menu,
  // update chip, parallel Waggle and branch rows) into the `sidebar-deferred` chunk and grouping
  // the acyclic `react-runtime`, `router-runtime`, `chat-shared-ui`, `lazy-shared-ui`, and
  // `change-request-shared` chunks keeps initial bytes, chat-surface bytes, and total asset bytes
  // within main's budgets while dropping entry bytes (231,424 -> 230,400), asset files
  // (612 -> 564), and chat-ready requests/chunks (117/112 -> 81/76).
  { name: 'renderer.initial.entry.bytes', from: 231_424, to: 230_400 },
  { name: 'renderer.assets.files', from: 612, to: 564 },
  { name: 'renderer.chat-ready.requests', from: 117, to: 81 },
  { name: 'renderer.chat-ready.chunks', from: 112, to: 76 },
  // User-message structured JSON cards, tall prose folding, and clickable non-image attachment
  // previews (#780): the JSON card, tree, parser, and attachment modal live in one lazy chunk
  // behind `USER_MESSAGE_PREVIEW_HOST` (+0 chat-ready chunks/requests; initial bytes unchanged);
  // the eager fold hook, attachment metadata preservation, and lazy slot cross one 4 KiB
  // chat-surface quantum (870,311 bytes vs 868,352), and the lazy chunk + source map cross one
  // asset-files quantum (565 vs 564) and one asset-bytes quantum (21,455,683 vs 21,430,272).
  { name: 'renderer.chat-surface.bytes', from: 868_352, to: 872_448 },
  { name: 'renderer.assets.files', from: 564, to: 568 },
  { name: 'renderer.assets.bytes', from: 21_430_272, to: 21_495_808 },
  // Every list and switch shows a change at the click, before the Host answers (after #770), on top
  // of #777: the sidebar's project archive, pins and conversation branches, and the focus that moves
  // on when a row leaves, load with the window, and the Follow-up queue's pending changes with the
  // chat surface.
  { name: 'renderer.initial.bytes', from: 2_015_232, to: 2_031_616 },
  { name: 'renderer.chat-surface.bytes', from: 872_448, to: 876_544 },
  // Conversation file-type icons, inline brand marks, website favicons, and Markdown file-link
  // disambiguation (#787): shared file-type/favicon utilities and SVG icon glyphs load with the
  // chat surface (initial entry and initial bytes stay unchanged).
  { name: 'renderer.chat-surface.bytes', from: 876_544, to: 917_504 },
  { name: 'renderer.assets.bytes', from: 21_495_808, to: 21_561_344 },
  { name: 'renderer.chat-ready.requests', from: 81, to: 82 },
  { name: 'renderer.chat-ready.chunks', from: 76, to: 77 },
  // Developer-tool brand marks, configured/self-hosted source-control matching, and direct
  // main-process favicon fallback (#789): adds inline brand SVGs, direct favicon resolution, and
  // DNS-pinned metadata SSRF guards in the main process (preload, initial bytes, and chat-ready
  // counts stay unchanged).
  { name: 'renderer.chat-surface.bytes', from: 917_504, to: 929_792 },
  ...startupEntrySteps(10_289_152, 10_354_688),
  { name: 'main.startup.modules', from: 5_392, to: 5_408 },
  // Parity fixes (#792, part of #702): the Session picker that pages the Host, the inspector's ⋯
  // menu, the merge controls and the workflow approval bar, all in lazy chunks (+31,926 bytes over
  // main 5c890df6e, which measures 21,539,496).
  { name: 'renderer.assets.bytes', from: 21_561_344, to: 21_626_880 },
  // Worktree Phase 1 (#804): default repo base branch detection, Start from remote toggle footer
  // and neutral ref badges in RunTargetPicker, and the Creation & branches card in Settings >
  // Worktrees (+2,157 bytes in chat-surface and +759 bytes in renderer assets, crossing one quantum
  // each; initial bytes and chat-ready counts stay unchanged).
  { name: 'renderer.chat-surface.bytes', from: 929_792, to: 933_888 },
  { name: 'renderer.assets.bytes', from: 21_626_880, to: 21_692_416 },
  // Worktree Phase 2 (#807): semantic worktree branch naming, deterministic folder slugs, custom
  // worktrees directory, and existing worktree reuse (Previous/Existing worktrees in the Workspace
  // popover, validated custom branch input in RunTargetPicker, worktree branch badge, and Settings
  // > Worktrees naming/folder controls). Crosses one 8 KiB renderer.initial.bytes quantum (measured
  // 2,036,836 vs 2,031,616) and one 4 KiB renderer.chat-surface.bytes quantum (measured 934,320 vs
  // 933,888); assets, preload, and main startup stay unchanged.
  { name: 'renderer.initial.bytes', from: 2_031_616, to: 2_039_808 },
  { name: 'renderer.chat-surface.bytes', from: 933_888, to: 937_984 },
  // Worktree Phase 3: Variant A WorktreeLaunchRow timeline (live checkout %, step/total elapsed
  // timers, 4-line setup output tail, structured Base/Branch/Folder details, Open terminal button,
  // and collapsed branch/duration trace). Crosses one 4 KiB renderer.chat-surface.bytes quantum
  // (937,984 -> 942,080); main startup modules, initial bytes, assets, and preload stay unchanged.
  { name: 'renderer.chat-surface.bytes', from: 937_984, to: 942_080 },
  // Source-control audit fixes (#797): named worktree branch hydration in session list/detail
  // queries, confirmation dialog error handling, public host lookup guard, and linear redaction
  // anchor. Folding `namedWorktreeBranchColumn` into `chat-folder-path-column.ts` keeps startup
  // modules within main's 5,408 budget; `host-node.bytes` crosses one 64 KiB quantum after #810
  // and #811 filled the previous ceiling (measured 9,767,920 vs 9,764,864).
  { name: 'main.startup.host-node.bytes', from: 9_764_864, to: 9_830_400 },
  // Inline visualizations Phase 1 (#806, ADR 0111): deferring InlineVisualization and its outcome
  // reporting off the chat-surface and initial boot chunks keeps initial bytes, chat-ready counts,
  // and total renderer assets unchanged while dropping chat-surface by two quanta. After #807-#811
  // tightened main startup headroom, the new visualization telemetry contract, frame guard, and
  // local-network IP classifier cross one quantum on main startup bytes and module count.
  { name: 'renderer.chat-surface.bytes', from: 942_080, to: 933_888 },
  ...startupEntrySteps(10_354_688, 10_420_224),
  { name: 'main.startup.modules', from: 5_408, to: 5_424 },
  // Fast Pull requests page (part of #702, ADR 0108): progressive per-host list queries, cached
  // last-known refreshing & per-host loading notices, and 100 ms hover/focus preloading for the
  // page and row detail (all lazy; initial bytes, chat-surface bytes, chat-ready counts, preload,
  // and main startup/lazy-module budgets are unchanged).
  { name: 'renderer.assets.files', from: 568, to: 572 },
  // Inline visualizations Phase 2 (#808, ADR 0111): the Session Host automatic Visualization check,
  // deferred `visualize_preview` Pi tool, four visualize-skill reference files, and live check
  // status/notice UI add Host startup modules (`main.startup.modules`), one CLI startup quantum
  // (`main.startup.cli-node.bytes`), one lazy `host-browser` quantum (`main.lazy-modules.bytes`),
  // and one `renderer.chat-surface.bytes` quantum (still 4 KiB below pre-Phase-1 main's 942,080).
  { name: 'main.startup.cli-node.bytes', from: 9_502_720, to: 9_568_256 },
  { name: 'main.lazy-modules.bytes', from: 11_993_088, to: 12_058_624 },
  { name: 'main.startup.modules', from: 5_424, to: 5_440 },
  { name: 'renderer.chat-surface.bytes', from: 933_888, to: 937_984 },
  // Issue tracker foundation (#702 PR 6a): issue tracker registry seam, GitHub/GitLab/TanStack
  // Source issue drivers (in the existing lazy driver modules), Migration 107 (`session_issue_links`),
  // Local Session protocol revision 42 (`linked-issues:*`, `issue:*`, `issues:*`), deferred `issue_*`
  // agent tools (in `pull-request-tools-module.js`), and lazy Session-side linked-issue UI. Initial
  // bytes, chat-surface bytes, chat-ready counts, GUI/CLI startup bytes, and first-turn prefix stay
  // unchanged; `renderer.assets.files` drops one quantum (572 -> 568).
  { name: 'main.startup.host-node.bytes', from: 9_830_400, to: 9_895_936 },
  { name: 'main.startup.modules', from: 5_440, to: 5_456 },
  { name: 'main.lazy-modules.bytes', from: 12_058_624, to: 12_189_696 },
  { name: 'preload.bytes', from: 28_416, to: 28_928 },
  { name: 'renderer.assets.files', from: 572, to: 568 },
  { name: 'renderer.assets.bytes', from: 21_692_416, to: 21_757_952 },
  // Issues page (#702 PR 6b): lazy `IssuesPage` chunk (21,846,761 raw vs 21,757,952); shared
  // lazy helpers sit in `change-request-shared` so initial, chat-surface, and asset files hold.
  { name: 'renderer.assets.bytes', from: 21_757_952, to: 21_889_024 },
  // Worktree Phase 4 (#812): fast checkout, warm pool, carry changes, upgraded picker, background send.
  { name: 'main.startup.cli-node.bytes', from: 9_568_256, to: 9_633_792 },
  { name: 'main.startup.modules', from: 5_456, to: 5_472 },
  { name: 'renderer.initial.bytes', from: 2_039_808, to: 2_056_192 },
  // Concurrent merges of #802 and #812 pushed main's startup bundle 1,377 B over 10,420,224
  // (measured 10,421,601 raw across gui, session-host, hive, run, and mcp).
  ...startupEntrySteps(10_420_224, 10_485_760),
  // Long user message collapse and non-desktop sender provenance chips (#817): moving the `mail`
  // and `user` icons from `lazy-shared-ui` to `chat-shared-ui` stops the chat surface from
  // pulling in the 10.9 KiB `lazy-shared-ui` chunk, so `renderer.chat-surface.bytes` drops one
  // 4 KiB quantum below main (930,496 raw -> 933,888 vs 937,984) and `chat-ready` drops one chunk
  // and request (82/77 -> 81/76) while initial bytes, assets, preload, and main startup hold.
  { name: 'renderer.chat-surface.bytes', from: 937_984, to: 933_888 },
  { name: 'renderer.chat-ready.requests', from: 82, to: 81 },
  { name: 'renderer.chat-ready.chunks', from: 77, to: 76 },
  // Favorite projects, order by use and project icons (#825): the window's project icon lookup
  // (adapter, service, handler, GitHub avatar cache) and Local Session revision 44 add startup
  // modules, and the picker's lazy chunks add renderer assets. `ProjectIcon` and its modules sit in
  // `first-load-shared`, and the `folder` icon the sidebar no longer imports in `chat-shared-ui`,
  // so the chat-ready requests and chunks hold at 81/76.
  { name: 'main.startup.modules', from: 5_472, to: 5_488 },
  { name: 'renderer.assets.files', from: 568, to: 572 },
  { name: 'renderer.assets.bytes', from: 21_889_024, to: 21_954_560 },
].concat(BUDGET_STEPS_WITH_REVIEW_DIFF)
