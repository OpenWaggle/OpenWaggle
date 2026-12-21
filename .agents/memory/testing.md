# Testing

Testing rules: test tiers and deadlines, temporary files and the pinned time zone, fixture
helpers and `fromPartial`, the React Compiler in component tests, renderer test types, and
CI-only test environment quirks.
Load when writing or debugging tests, or changing Vitest configuration.

## Vitest runs on Bun: what differs from Node

Every tier runs as `bun --bun vitest` (ADR 0064); `bun run test:node-runtime` (Unit Tests CI job) runs the unit tests of `src/main`, `src/shared` and `packages` again on Node.js 24, which they ship on. Bun 1.4.4 differs from Node in ways that break tests, not product code, and the tier configs or test helpers absorb them:

- Bun's builtin ESM named exports are fixed once the first importer loads them, and `syncBuiltinESMExports()` does nothing. Patching `os.homedir` or `net.connect` on the module object never reaches `import { homedir } from 'node:os'`. The tiers alias `node:os` to `scripts/test-support/node-os.ts` so `homedir` follows the per-file HOME. The same gap affects the trusted-main extension network guard in product code.
- `'__esModule' in namespace` is true for every ES namespace, so Vitest's external interop returns the wrong object when test-transformed code imports a package whose default export is a namespace (zod's `export { z, z as default }`). Listing the package in `server.deps.inline` fixes it. None needs it since OpenWaggle stopped importing zod; the MCP SDK's own `zod/v4` import loads natively.
- A bare `undici` resolves to Bun's partial builtin (no `MockAgent`); the tiers alias it to the npm package.
- `ChildProcess` pipes and `Event.isTrusted` are accessors that cannot be assigned (`pipedChildProcess()` in `src/main/test-support/`). `fs.access` resolves `null`. `readdir` order differs. A `maxBuffer` error's `code` sits on its prototype (`errorCode()` in `@shared/utils/node-error`).
- `bun --bun` puts a directory first on `PATH` whose `node` is Bun; `nodeRuntime()` skips it.
- With no `node_modules` above it (a scratch repository under the temp directory), Bun resolves a package from its global install cache. `bunfig.toml` sets `install.auto = "disable"` so such a lookup fails as on Node.
- oxlint's RuleTester refuses Bun (it needs a 6 GiB `ArrayBuffer`), so the custom lint rule tests run through `oxc-parser` (`scripts/oxlint/__tests__/lint-rule.ts`).
- Bun's `tty.ReadStream` destroys itself on EAGAIN, so node-pty gave no output; `patches/node-pty@1.1.0.patch` polls the master with `fs.read` on Bun.

## A jsdom test file cannot import a module written during the run

In a `// @vitest-environment jsdom` file, `await import(path)` of a file the test wrote (into its temporary directory or another new directory) fails with `Cannot find module`: Vite resolves it in the client environment and does not see the new directory. A file that existed before the run imports fine, and a node-environment test file imports new files natively. So the GitHub Issues extension fixture's jsdom tests import its TypeScript sources from `fixtures/extensions/`, and `github-issues-fixture.unit.test.ts` (node environment) imports the `modules/*.js` the install builds (`scripts/extension-qa-fixtures.ts`).

## Runtime-importing unit tests time out under heavy machine load

The unit tests that import the app runtime (`settings-*.unit.test.ts`, `runtime-usage-statistics`, `runtime-idle-cache-warming`) reset it in a `beforeEach` that can pass its 60 s hook limit when the machine is busy (load average above about 20, for example several agent Sessions building at once). `bun run verify` and the pre-push hook then failed on files the change never touched, while they ran the whole unit tier; since December 2026 they run only the tests the change affects, which still includes these whenever a change reaches the runtime. An earlier note blamed `build/session-embedding-model/`. That was wrong: they also fail without it, and pass alone once the load drops. Rerun them alone, or rely on CI, before suspecting the change.

A Mac that sleeps does the same with no load. "Test timed out in 60000ms" in a file whose run Vitest reports as a few seconds, in a different file each time, matched a system sleep in `pmset -g log` ("Entering Sleep state due to 'Maintenance Sleep'") every time (December 2026, PR 1 of #597): a run that spanned an 82 s sleep failed, one that spanned 904 s passed by luck. Eight such files ran 10 times each, alone, with 0 failures on the PR 1 branch and on main while awake. `caffeinate -dims <command>` holds most sleeps off, but a closed lid still sleeps.

## A wait for a child's first output counts output already emitted

`releaseValidatedChild` (`src/main/utils/validated-child-process.ts`) waited for a helper's `ready` with `stdout.once('data')`. `profile-credential-owned-files.ts` attaches its output listener at spawn and validates (two `fs` calls) before it calls the release. When the helper wrote `ready` first, that listener took the chunk and the release waited forever, with the helper waiting on stdin: `profile-credential-owned-files.unit.test.ts` hit its 60 s timeout in the Bun unit tier three times (November and December 2026). The release now takes `stdout.readableDidRead` as `ready`, and refuses a helper whose `exitCode` or `signalCode` is already set (its `close` went the same way). The race needs the parent's thread held for longer than the helper takes to start (about 20 ms): with 6 CPU burners running, 6 of 4,500 reads hung. When pipe data and `fs` results are both waiting, Bun can run the pipe data first, so a busy event loop is enough there; Node needed a synchronous stall after the spawn. To reproduce, add a setup file whose `beforeEach` starts a `setImmediate` chain that burns 40 ms per turn: the file failed 11 of 11 runs before the fix and passed 60 of 60 after. Stop the chain by a per-test token, or chains stack across tests and trip the FIFO test's own 1 s deadline. Still open on Bun: a spawn `error` emitted before the release subscribes leaves `exitCode` null and is missed (Node sets it to -2).

## `fromPartial` hides fixture mismatches as well as expressing them

`fromPartial` from `@total-typescript/shoehorn` casts. Wrapping a whole test fixture in it
makes type errors disappear whether the partiality was intended or not: a field with an
outright wrong type (`switchToLocalMode: 'not-a-function'` where `() => void` is required)
compiled silently once the object was wrapped. Verified while building the renderer test
type guard — the guard passed with the broken fixture until the wrapper was removed.

Use it only where a large type is deliberately stubbed and the test asserts on a subset.
When a fixture is *meant* to be complete, keep it unwrapped so a missing or wrong field
is reported. Two of this repository's own fixtures were failing for exactly that reason:
required fields had been added to `SessionContextRowState` and never added to the fixtures.

## The React Compiler now runs in component tests

`vitest.component.config.ts` applies `reactCompilerPreset()` via `@rolldown/plugin-babel`,
matching `electron.vite.config.ts`. Before this, component tests exercised un-compiled
output while the app shipped compiled output, so the suite was structurally blind to
compiler-interaction defects.

Proof it now bites: deleting the scoped `'use no memo'` from `FileTree.tsx` — the directive
that fixed a navigator rendering zero rows in the app while tests passed — fails 5 tests.
Before the change, removing it failed none.

The unit config runs in `environment: 'node'` and renders nothing, so it needs no compiler.

## The renderer test type exemption list is empty; keep it that way

`scripts/renderer-test-type-exemptions.json` is `[]`. Every renderer test file typechecks
under `tsconfig.renderer-tests.json`, enforced by `bun run typecheck` (the runner's `typecheck` step, also in `bun run check`
and `bun run verify`), which is binary per file: any test file with a type error fails. The
dominant fix while clearing the original 330 was typing fixture factory values
(`ChatTextPart`, `UIMessage`, `SessionNode`, `MessageChatRow`, `ChatPanelSections`, etc.)
so a literal like `type: 'text'` or `role: 'assistant'` is checked against the interface
instead of widening to `string`. Type the value (`const part: ChatTextPart = {...}` or
`satisfies`), not the function's return: `openwaggle/no-unneeded-return-type` rejects the
return annotation. Do NOT use `fromPartial` to silence a whole-object
mismatch — it casts and hides real errors.

## Filed under "Renderer And Session Memory"

- Interrupted E2E fixtures seed both `session_runs` and `session_active_runs` within the Session transaction. Sidebar rows can read the branch projection while exact filter counts read the canonical Run; seeding only one produces contradictory UI state.
- E2E and diagnostic code that opens the application database must use the canonical Session Host database path (`session-host/session-host.sqlite`) through the shared fixture/path helper. `userData/openwaggle.db` is only the pre-cutover source and is absent for a fresh profile.

## Filed under "Product And UX Memory"

- Native resize tests must establish their input precondition and await the renderer's responsive state, not just `BrowserWindow.setContentSize()`, which returns before ResizeObserver runs. Hidden iframe pointer delivery can miss on macOS as well as Linux/Windows: non-privileged tab tests use delegated DOM clicks while host follow-ups retain trusted keyboard activation. CI preserves Playwright reports even when retries make the job green.

## Filed under "Access Modes And Authorization Memory"

- Guard visible strings with a source scan, not `queryByText('some-id')`. Exact-match queries stay
  green when an identifier is appended to a label, which is how `pi-tui-custom` survived its own test.
  A source scan is only worth its name if it recurses and includes `.ts`: the first version walked two
  directories non-recursively with a `.tsx` filter, so it could not see nested components, other
  features, or the label maps in plain modules, and it reported green while user-facing copy named the
  runtime. Prove such a guard fails by injecting a leak before trusting it.

## Filed under "Tooling Memory"

- Tests never see the real user's home. On 2026-10-07 a dev test run migrated a maintainer's real `~/.openwaggle/mcp.json` (entries rewritten to overrides, one server dropped), because MCP migration, Pi credential/settings migrations, Pi session discovery, and the cache-warming settings fallback resolve paths from `os.homedir()` and Pi's `getAgentDir()`. `scripts/test-support/isolate-user-home.ts` is the first setup file of every Vitest config (unit, integration, component, coverage, default): it points HOME/USERPROFILE, `PI_CODING_AGENT_DIR`, and `OPENWAGGLE_USER_DATA_DIR` at a per-file temp dir, unsets `PI_CODING_AGENT_SESSION_DIR` (Pi would write every session file there) and `OPENWAGGLE_HOST_TMPDIR` (so tests run from an agent shell need no `env -u`), and fails the file, and every test (`beforeEach`), when one resolves to `os.userInfo().homedir`. It lives under `scripts/` because Biome's `noProcessEnv` covers `src/`. A test needing other locations sets its own temp dirs; never point one back at the real home, not even a symlink inside it (`isolate-user-home.ts` checks only HOME itself). Tests and harnesses that need AWS get copies or short-lived credentials: the Bedrock test gets 0400 copies of `~/.aws/config` and the SSO cache (`scripts/perf/lib/aws-sso-home.ts`), and every agent-context eval Run (YOLO, real model) gets exported role or STS session credentials in its environment and no `~/.aws` at all (`scripts/evaluate-agent-context-aws.ts`).
- Perf and eval harnesses (`scripts/perf/**`, `evaluate-agent-context*`, the benchmark's OpenWaggle row) launch the app and every `openwaggle` CLI in their own process group, so Ctrl-C reaches only the harness and Node skips `finally`. `launchApp` and `createPerfProfile` register with `scripts/perf/lib/interrupt-cleanup.ts`, whose SIGINT/SIGTERM/SIGHUP handler stops the groups, then disposes the profiles (Host included), then exits 128+signal. A new launcher that spawns detached outside `launchApp` must register there too.
- Tests leave no temporary files (#358). A beta.25 run left ~200 dirs (58 MB) in TMPDIR. `vitest-temporary-root.ts` (the `globalSetup` of every config) makes one run root, `/tmp/owvt-*` on POSIX (Unix socket paths cap at ~104 bytes; the macOS per-user temp dir would push Session Host test sockets past it), and removes it at the end of the run. `isolate-user-home.ts` gives each file `<root>/f*/` holding the isolated home, user data, and `tmp/`, which TMPDIR/TMP/TEMP point at. Its `afterAll` (first setup file, so it runs last) fails the file if `tmp/` is not empty, listing each entry with a sample of its contents, then removes the file directory. Tool caches (`jiti`, `node-compile-cache`, `tsx-<uid>`) do not count. A file whose tests are all skipped (platform-gated suites) runs no `afterAll` at all: that was the `ow-test-user-*` leak, and the run root removal covers it. `globalSetup` teardown errors do not fail a Vitest run, so the per-file hook is the guard. Common leak causes: a helper's `mkdtemp` with no teardown (use `temporaryTestDirectory()` from `src/main/test-support/`, which removes the directory in `onTestFinished`, and only works inside a test, not a hook); a test calling a setup helper twice into one variable; code under test writing into its own temp files (Pi codemode's `image()` writes `pi-codemode-*`, the trusted-main runtime's per-process `openwaggle-trusted-main-*` cache). Pi's `ModelRuntime.registerNativeProvider`/`registerProvider`/`unregisterProvider` start a refresh they do not await, and it writes `auth.json` and `models-store.json` into the agent dir after the test removed it. Await `modelRuntime.refresh({ allowNetwork: false })` after dispose (refreshes are serialized) before removing the dir, as `cleanupOpenWagglePiSessions` does.
- `expect(buffer).toEqual(other)` compares element by element and blocks the event loop: two 8 MiB Buffers took ~8.5 s, so `filesystem-session-export-bound-installer.unit.test.ts` crossed its 60 s test timeout under CI load (Vitest reports the test as timed out, not the comparison as slow). Compare bytes with `Buffer#equals` (native `memcmp`) and check `.length` when the sizes can differ.
- Tests run in one pinned zone (#358 gate). `TEST_TIME_ZONE_ENV` (`vitest-tier-options.ts`) sets `TZ=Pacific/Kiritimati` (UTC+14, no DST) in every config's `test.env`, so the machine's own `TZ` never reaches a test; `OPENWAGGLE_TEST_TIME_ZONE` replaces it, and the nightly `unit-west-of-utc` job runs the unit tier at `America/Adak` (UTC-10, DST). Chosen over a nightly-only check because the pin runs in `bun run verify` and the required Unit job at no cost, so a local-date mistake fails on the PR instead of the morning after merge, and results stop depending on whether the developer is near UTC (CI runners are UTC, which hid the usage-cost bug: `Date.UTC(2026, 9, 13, 22, 30)` is after a local-noon `NOW` at UTC+14). Node applies a runtime `process.env.TZ` change, so `vi.stubEnv('TZ', ...)` switches zone inside one test.
- Component tests keep Vitest's 10 s hook / 5 s test deadlines. A cold dynamic import of a large graph (the workspace lifecycle hook) took ~10 s at load 20 and failed the first test's `beforeEach`. Import once in `beforeAll(..., COLD_IMPORT_TIMEOUT_MS)`; `cold-import-hooks.unit.test.ts` scans the component tier for imports or `await loadX()` in `beforeEach`, and `beforeAll` imports without a deadline. Tests that re-import after `vi.resetModules()` pay the cold import each time and take the same deadline on the `it`.
- `bun run test:coverage` must use each tier's deadlines. Its projects take `NODE_TIER_TIMEOUTS`/`COMPONENT_TIER_TIMEOUTS` from `scripts/test-support/vitest-tier-options.ts`, which the tier configs also use. With none, 26 tests in 10 files hit Vitest's 5 s default on a clean main.
- Seeded QA sessions written straight to SQLite have no Pi session file. A run in one persists Pi's snapshot, which does not contain the seeded nodes and replaces them. Seed fresh fixtures for each run that sends a message, or use app-created Sessions.
- Unit, integration, and component tests belong in nearby `__tests__/`. There is no E2E suite (ADR 0033).
- A test that spawns many real child processes is an integration test (`*.integration.test.ts`), not a unit test. The protected profile-credential store runs every owned-file read/write/list/unlink in a fresh child script process (`profile-credential-owned-file-entry.ts`), so one staging test spawns 20–300 processes. Under the full parallel unit suite on a busy Mac each spawn slowed from ~90 ms to 1–5 s, and those tests became the only recurring pre-push timeouts. Raising `testTimeout` again would not have fixed this. The eight spawn-heavy files now live in the integration tier, which CI still runs on every PR; the unit tier keeps the files that spawn only a handful of processes.
- A test that needs seconds of CPU is an integration test too: the pre-push hook runs the unit tests a branch affects, often hundreds of files, on a machine other agents load, and such a test misses its wall-clock limit there while it passes alone. `sqlite-session-export-selected-path-cache` (250,128 SQLite rows, about 11 CPU-seconds, 30 s limit) took 16 s alone at load 26 and over 30 s at load 21; `session-resource-backfill-catalog-progress` (512 image captures, about 3.5 CPU-seconds, 15 s limit) took 4 s and then 12.7 s alone. Both moved to `*.integration.test.ts` in December 2026 (`ci-reliability.md`, "Timeouts in the local pre-push under load").
- Node 24 Vitest workers abort in better-sqlite3@12.11.1 teardown (`Statement::~Statement()` → `RemoveEnvironmentCleanupHook`). Keep one better-sqlite3 in the install: `@effect/sql-sqlite-node` once pulled v12 beside the app's v13, and the duplicate native addon stopped the full parallel unit suite. The Host's `effect/sql` client is now in-repo (`src/main/services/sqlite-client.ts`) on the root better-sqlite3.

## A mocked `@/shared/lib/ipc` answers like the real bridge

The renderer's `api` proxy answers every name: a member the preload lacks is a no-op subscription
(`on*`) or a rejected call, so `typeof api.x === 'function'` is always true and renderer code
calls contract members unguarded (`openwaggle/no-api-typeof-guard`). A test that mocks
the bridge with a plain partial object answers `undefined` instead and throws where the app never
does. Wrap the members: `vi.mock('@/shared/lib/ipc', async () => ({ api: (await
import('@/test-utils/preload-api')).preloadApi(apiMocks) }))`. Session resource tests that keep one
`listSessionResources` list spread `sessionResourceCatalogOver(list)` from
`features/session-summary/hooks/__tests__/session-resource-catalog.fake.ts` for the paged reads.

## A control that goes inert while a save is in flight drops the next click

`SegmentedRadioGroup` (and anything passing its `pending` prop) reports `aria-busy` on the group
and `aria-disabled` on each option while a save is in flight, and `select` returns early — a click
in that window is silently dropped, not queued. A test that fires two saves back to back must
`await waitFor` the busy state clearing between the clicks:
`expect(screen.getByRole('radiogroup', { name: ... })).not.toHaveAttribute('aria-busy')`.
The symptom when it races is an assertion whose mock shows `Number of calls: 1` with the first
click's args — the first save's `.finally` re-render lags the mock's resolution under load, and
the second click lands while the handler closure still sees `pending`. That was the red
`Integration & Component Tests` job on PR #495 (`PiSessionContinuationSetting.component.test.tsx`);
the mock resolving immediately does not make the re-render synchronous.

A `findBy*` (or `waitFor`) that sees an element from a render nothing pressed for, such as a list
that resolved suggestions open, can return before React runs that render's passive effects: React
runs them in a later task, and under load the test's next press comes first. A `document` listener
the shown element relies on belongs in `useLayoutEffect` (`usePressElsewhereCloses`): the `@` list
stayed open in 1 of 40 runs of `Composer.mention-press` eight at a time, and 0 of 80 after. Its test
renders with `createRoot` outside `act` and presses from a `MutationObserver` callback, which runs
before React's next task, so it fails every time with `useEffect`.

## Reused workers in the unit and component tiers

- The unit and component tiers run with `isolate: false` (`REUSED_WORKERS` in `scripts/test-support/vitest-tier-options.ts`). Under `isolate: true` each file paid again for Effect, Pi's SDK (about 4.9 s per standalone import) and jsdom: 60% of unit worker time was imports. `scripts/test-support/reused-worker-isolation.ts` must stay the first setup file: it resets Vitest's module graph and mock registry through `__vitest_worker__`/`__vitest_mocker__` (it throws if a Vitest upgrade moves them), restores env, cwd, timers, process listeners, globals, the builtins that the trusted-main egress guard patches, and jsdom's document and storage. It cannot reset state kept inside an external package, such as Pi's Bedrock client cache: a test that reads such state clears it first.
- Restoring a patched builtin's module object is not enough on Node. The trusted-main escape guard replaces `child_process.execFile` and publishes the wrapper with `syncBuiltinESMExports()`, which also replaces the ESM named exports; `restoreWorkerProcess` must call `syncBuiltinESMExports()` after restoring the builtin objects or a later file's `import { execFile } from 'node:child_process'` keeps the guard's wrapper, and `promisify(execFile)` resolves to the child's stdout instead of `{ stdout, stderr }`. That was the flaky `cli-shim-service.unit.test.ts` failure (the call is a no-op on Bun, so the Bun unit tier never saw it).
- Vitest stores a mocked module's mock in that module's fetched `meta` (`meta.mockedModule`). A reset that keeps the node lets one file's factory mock answer a later file that automocks the same module. The reset therefore waits (at most 2 s) for the imports the previous file left running, then drops every non-Vitest node from the three `evaluatedModules` maps. If it reset nodes in place, a late `import()` or lazy component would put its node back, evaluated against the next file's mock registry. Those CI failures did not reproduce locally, even when replaying a worker's exact file order; they show up only as timing races on the runner.
- The reset clears listeners that test or app code left on jsdom's window and document, but not those added by an external package. React marks the document and a portal's body once, and is not evaluated again, so removing its listeners broke every later portal (context menus) in that worker. It also clears pending animation frames and `process.exitCode` (Bun ignores `undefined`, so the reset sets 0).
- Leaks that only show with reuse: a lazily loaded component whose import resolves in a later file (mock it), a `FileHandle` left to the GC, a module cache in a dependency. Bisect with an order file and a sequencer that replays one worker's file order.
- jsdom 31 runs `requestAnimationFrame` callbacks and its focus fixup (scheduled whenever a focused element is removed) on one interval, started through the global `setInterval` and stopped once idle. A fake `setInterval` (`vi.useFakeTimers()`, as `PanelRail.component.test.tsx` uses) or the reset's clearing of leftover timers took that interval, and jsdom kept its handle and never scheduled another: every later file in the worker that waited on a frame callback hung (TerminalPane, Browser preview bounds, SourceView). Main showed 0 failures; with jsdom 31, `--maxWorkers=1 --no-cache` failed 26-41 tests and parallel runs failed different files each time. `patches/jsdom@31.0.1.patch` makes that loop keep the Node timers jsdom loaded with, and `reused-worker-isolation.integration.test.ts` fails without it. To bisect an order-dependent component failure, run `--maxWorkers=1 --no-cache` (the results cache reorders failed files first and hides it), take the file order from `--reporter=verbose`, then pair each earlier file with the failing one.
- A component-tier failure whose message is `TypeError: null is not an object (evaluating 'idlUtils.implForWrapper(window._document)._location')` is not about the assertion's logic: chai's loupe inspector walks every own property of the assertion's objects to format the failure, reached a jsdom `File` whose `FileImpl._globalObject` is a previous file's torn-down window, and crashed reading its `location`. The recorded call args came from another file's `vi.fn()` (a `@/shared/lib/ipc` mock factory leaked across files; one file's mock recorded another file's `File`, e.g. `shot.png` in `useFileAttachment`'s assertion), so the underlying failure is cross-file mock leakage — sometimes crashing the whole worker (`Worker exited unexpectedly`, files lost). Seen locally in about a third of full component-tier runs on the PR #495 merge (different victims each run: `ComposerImagePaste`, `useFileAttachment`, or none); never on CI, which shows it as a load race like the other reuse leaks. The next file's own assertion is the victim: fix the leak (or its trigger — an async mock factory or fire-and-forget async left running at file end), not the assertion.
- The first import of `src/main/runtime` transforms the whole app: 40 s on a busy Mac, over 190 s at load 25+ (transform 140 s). A hook that does it cold needs a `beforeAll` with its own timeout, imported sequentially (not `Promise.all` of modules that import each other).
- `timeout <n> bun --bun vitest ...` kills the CLI but leaves its worker processes running at 100% CPU, orphaned to PID 1. Several of them doubled every later timing. After any killed run, find the orphans whose command contains this worktree path and kill them by exact PID.
- `scripts/coverage-uniqueness.ts` builds the nightly per-file coverage index, and the advisory `coverage-uniqueness` check step compares a branch's new test files against it. Advisory steps (`advisory: true` in `step-model.ts`) pass whatever they exit with. Their findings print after the summary locally and become job-summary notices on Actions, so the green output budget still applies. The required CI job contract is fail-closed, so the step gets its token in the separate `test-advisory.yml` workflow.

## Filed under "Electron E2E launches ignore a running dev app, but a dirty tree blocks checkouts"

`git worktree` operations can leave worktree backlinks dangling after nested git-fixture tests run; `git worktree repair <path>` from the main checkout fixes them. Git hooks export `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE`, so hook scripts that invoke the test suite must unset those first or git-spawning fixtures fail with "this operation must be run in a work tree".

## Filed under "Startup compatibility needs persisted-profile tests"

Linux terminal integration and E2E jobs explicitly install zsh. Shell-specific PTY tests assert the selected shell because the production fallback chain can otherwise exercise Bash while a test claims to cover zsh startup files. CI step changes also need the exact step contract and workflow AST hash updated without weakening the existing required gates.

GitHub's Linux runner completion directories can fail `compaudit`, leaving interactive zsh blocked on a trust question. Repair ownership/write permissions only on audited paths in disposable CI runners, then require a clean audit. Do not bypass the user's completion security check in production.

## Hidden Electron QA with a faux model (December 2026, #577)

- A faux router that finds the prompt by a marker must skip the Host's run-identity message: it carries the Session title, which is the first prompt, so a later prompt matched the first one. Match only text that starts with the marker; a prompt with attachments is still one `user` text block with `[Attachment: …]` lines after it.
- Stop the QA app with `bun run dev:debug:stop <port>`, which leaves a stop request in `$OPENWAGGLE_HOST_TMPDIR/openwaggle-qa-<port>.lease/` for the launcher and checks the port closed. `pgrep -f start-electron-qa.ts` also matches the `bash -c` wrapper; killing that used to leave the app on the port, and since December 2026 the launcher shuts down when its parent is gone.
- Seed Host data (a Chat moved to a project) with `sqlite3` on `<profile>/session-host/session-host.sqlite` while the app runs, then reload the page.

## A test's in-process Session Host drains before the test closes it (PR #580)

A test whose Host work runs in its own process installs the Host with `installSessionHostTestRuntime()` (`src/main/test-support/session-host-test-runtime.ts`) and calls its `stop(dispose)` in `afterEach`; `setUpChatHiveHost` and `installChatFolderHost` do. Cause: a test returns once its scripted agent resolved what the test awaits, not when the Run settles, and the old teardown closed the app runtime under the Runs still going (the Run coordinators are `Effect.forkDetach` fibers holding the old database). They failed on it (`Durable Run coordination failed`, `SqlError: Failed to prepare statement`) and called `tryGetSessionHostEventRuntime()?.liveness.requestDrain()`, a module global, which on a slow runner was the next test's liveness: that test's first Run failed `host_draining`, on Linux CI only. A passing local run logged seven such failures that happened to land between tests. Rule: drain the test's own liveness, wait for its `requestShutdown` (no Run, Follow-up delivery, wait or operation owner left), close the gateway and app runtime, and uninstall the Host last, so work that ends late finds a Host refusing it. The wait fails after 20 s naming the held owners. Not waited for, as a real Host stop does not: the fire-and-forget Hive cleanup pass and Hive wake check each Run's end starts; they start no Run once drained and log `Hive cleanup pass failed` or `A Hive wake failed` on the closed database. To reproduce such a race, slow only Runs still going once their test tears down (a flag set at the top of `afterEach`, a 300 ms sleep after the scripted agent returns): 10/10 runs failed before, 20/20 passed after. A 300 ms tail on every Run also trips within-test races in `chat-move*`: a move or a start while the Chat's Run, or a Hive wake after its Worker, still runs.

## A test's child process or worker runs a typed fixture by path

No test runs JavaScript from a string (`node -e`, `new Worker(source, { eval: true })`, a `data:` URL, `node:vm` source of its own). What a test starts in another process or thread is a typed module under `tests/fixtures/` (`child-process/`, `mcp-stdio-server/`, `package-runner/`, `session-host/`), named through `src/main/test-support/script-fixtures.ts` and given its values as arguments, environment or `workerData`. The stub stdio MCP server is one module whose first argument names a scenario (`mcpStdioServerArgs('whoami')`); add a scenario there rather than a new server.

- The scripts `script-fixtures.ts` names for a child process or a worker are `.mts`: Node 24 warns on stderr (`MODULE_TYPELESS_PACKAGE_JSON`) when it starts a `.ts` module from this package, which has no `type`, and that warning lands in the stderr tests read. Two kinds are `.ts`: the Pi extensions in `tests/fixtures/pi-extensions/`, which Pi loads itself, and the stand-ins in `tests/fixtures/child-process/*.ts` that the scripts' tests start (`scripts/test-support/child-process-fixtures.ts`, typechecked with `tsconfig.scripts.json`).
- The `.mts` scripts and the Pi extensions are in `tsconfig.node.json`, not `tsconfig.scripts.json`: a fixture that imports a src/main module by its `.ts` path (Node needs the extension) fails TS2878 from another project.
- A refusal test that proves the trusted-main guard blocks a child process or worker names `--version` or a missing file, so a regression fails on the missing denial without running source text.
- Code a test installs for the product to load (a Pi extension, a trusted main extension, an npm package's MCP server bin) is a fixture file copied into place, never source written from a string: `installScriptFixture` (`script-fixtures.ts`) copies it and writes its values as JSON beside it, which the module reads from `import.meta.url`. Pi extensions are in `tests/fixtures/pi-extensions/`, trusted main extensions in `tests/fixtures/trusted-main/` (named by `src/main/test-support/trusted-main-fixtures.ts`, staged as `dist/main.mts` with `dist/values.json`). Each egress case is its own module importing only the form it is named for: in one module holding every form, a guard that missed one form still denied the activation through another, and the case passed falsely. Bun's cases live in `egress/bun/`, a TypeScript project of its own that `tsconfig.json` references (so `bun run typecheck` checks it) and `tsconfig.node.json` excludes: its `bun.d.ts` types the static `import { connect } from 'bun'` case without giving the node project a `bun` module.
- A fixture installed under a `.js` name (a Pi package's extension, a bin under node_modules, where Node strips no types) is TypeScript with no type syntax. An untyped parameter gets its type from a default value (`extension(pi = UNUSED_PI)`) rather than an annotation.
- Fallow resolves `new URL('./file', import.meta.url)` as an import: a fixture naming a file that must not exist builds the path with `path.join` instead.
- Hidden Electron QA (December 2026): `OPENWAGGLE_AUTOMATION_PI_EXTENSIONS` fixtures load in the app-wide Pi catalog as well as a project's, because a Chat reads the app-wide one. The `dev:debug` profile is removed when the launcher stops, so persistence across a restart is checked by stopping the detached `session-host-internal` process (it restarts) and reloading the renderer. In codemode there is no `setTimeout` (use `wait_for`), every `electron_devtools` call needs the launch's `pageId`, `take_screenshot` writes only inside the launch's evidence folder, and the sidebar row menu is not in the accessibility snapshot: open it with a `pointerdown` on "Open session actions for …" and click its buttons from `evaluate_script`.

- `chat-hive.test-harness.ts` (December 2026): `startPayload(session, text)` keys idempotency on the text, so a second start with the same text replays the first and runs nothing; give each start its own text. `chatHive.asHost(effect, agent)` runs a Host effect (a Scheduled task firing) with the scripted executor. A scripted Run writes no `session_nodes`; insert rows with `kind` `user_message`/`assistant_message` and `content_json` `{parts:[{type:'text',text}]}` when a test needs a transcript.
- A test that runs a Scheduled task now while the Host's scheduler runs must not give it a fixed time of day (December 2026). A daily or hourly-or-slower task fires up to 5 minutes before its time (jitter, `runAt = max(created, nominal + jitter)`), so a task created in that window is due at once, the scheduler fires it itself, and the run-now is refused `run_already_in_progress`. `chat-scheduled-tasks-hive-tool` set `08:00` UTC and failed only on CI runs between 07:55 and 08:00 UTC (three of three failures); faking `Date` (`vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now })`) at 07:59:30 failed it 15 of 26 times on Bun and Node. Use `dailyFarFromNow()` (`chat-scheduled-tasks.test-support.ts`); `runNowAndSettle` now fails at once on a refused run-now instead of waiting 10 s.
- A scripted model backend for hidden Hive QA must pick its reply from the newest user message only. A Worker's report wakes the Queen with a new user message; a backend that searched back for the person's last prompt ("spawn a Worker") spawned again on every report, and the Hive grew by a Worker every 300 ms until the backend was stopped. Cap scripted spawns as well.

## CI's Node integration step and Git version (PR #610, December 2026)

- CI's two Node Integration Tests jobs run `bun run prepare:native:node && bun run test:node-runtime:integration:raw --shard=<n>/2`; the Bun integration tier does not cover them. A module a plain-Node child script loads in a test must import relative `.ts` files by name and no path alias.
- CI's ubuntu runner had Git 2.56.1 while this Mac had 2.53.0: Git 2.56 stops `git add` over a `.gitmodules` that sets `update = !command`. A Git-facing change can be run against a newer Git built in a scratch folder (not installed) before pushing.
- A real-Git test with thousands of long paths commits with `--quiet`: the test harness's `git()` has Node's 1 MiB buffer. Building Git 2.56.1 without cargo needs `NO_RUST=YesPlease`.
- A Session's scratch folder is emptied when the Session is archived, so a tool built there (the Git 2.56.1 build) must be checked with `--version` before each run.
- The Mac takes "Maintenance Sleep" during long test runs (`pmset -g log`), which looks like a 15-minute hang with no output; start long test commands under `caffeinate -is <command>`.
- A sentence or choice built from a folder listing must sort it first: `readdir` order differs by platform (APFS sorted, ext4 not), so "the first not-checked-out submodule" was A on macOS and B on the Linux CI runner (PR #610). Sort names part by part by code units, so each one comes right before those inside it (`byNameOutermostFirst`).
- A real-Git test must not depend on the machine's Git identity or other global config: CI has none, so `git rebase` exited 128 before starting and a "code is not 0" assertion passed for the wrong reason (PR #610). Assert the precondition a setup is meant to leave (the `rebase-merge` folder), and reproduce CI with `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` naming a file that sets `user.useConfigOnly=true`.
- The Hive refuses a `follow_up` that would start a fifth running Worker (`parent_concurrency_limit_reached`); a follow-up to a Session that is already running is queued instead. A reviewer's scratch clone with `node_modules` symlinked to the checkout's writes Vitest's cache through the link.
- A real-Git test that needs a commit, merge or rebase gives Git the tester identity (`gitAsTester` / `TEST_IDENTITY`): macOS Git guesses one from the hostname and ubuntu runners do not. Code that looks at a Git directory's HEAD uses lstat or readlink, because `core.preferSymlinkRefs` can make it a link that leads nowhere (running the suites with that setting on found two product reads that followed the link).
- `Effect.promise` turns a rejection into a defect that `Effect.catch` never sees: a check meant to answer no on any failure reads through `Effect.tryPromise` (`verifySessionWorkingPath` refused for a removed worktree until PR #610).
- A bare revision is ambiguous in `rev-list`, `log`, `diff`, `diff-index` and `diff-tree` when a file by that name exists in the working folder (a submodule tracking `HEAD`); end revisions with `--`.
- `--ignore-missing` applies only to revisions Git reads after it, so put it before `--stdin`; in a shallow repository read a cut commit's parent from `log --pretty=raw`, since `<commit>~1` does not resolve past the cut.
- `--exclude` patterns before `--branches`, `--tags` or `--remotes` match below `refs/heads/`, `refs/tags/` or `refs/remotes/`, so `--exclude=refs/remotes/x/*` before `--remotes` matches nothing. Simulate a newer Git's reflog message on a symref with `git symbolic-ref -m <message>`.
- A stop of a Git child (`superviseGitChild`) signals Git first, then each process before the ones it started. It signalled deepest first until December 2026, and Git, signalled last, could see its child die and take that as an answer: it writes a file unfiltered when a filter that is not `required` dies, and commits when a hook line `slow || true` passes. With 1 ms between the two `kill` calls Git finished and exited 0 in 26 of 30 runs on this Mac, so the stopped handoff resolved; with none, 0 of 500. On CI `workspace-handoff-submodule-limit` failed that way twice on 15 December 2026, its refusal `undefined`. To reproduce a race between two synchronous calls, block between them (`Atomics.wait` in a `process.kill` spy, as `git-mutation-bounds-signal-order.integration.test.ts` does); CPU load on a ten-core Mac did not open it.
- A Git remote on another machine in a test: `ssh://example.test/<folder>` with `core.sshCommand` pointing at a stand-in that execs the command here and `ssh.variant=simple` (`fakeSsh`), so fetch and push use Git's real SSH transport.

## Measuring Vitest time (December 2026)

- Vitest 5's summary prints phase percentages only; a reporter that sums each file's `setupFetchDuration`, `collectFetchDuration`, `setupDuration`, `collectDuration` and `result.duration` in `onTestRunEnd` gives seconds. For a local timing run, delete `node_modules/.vitest-cache` and `node_modules/.vite/vitest` first: CI starts without either.
- `scripts/__tests__/release-ci-policy.unit.test.ts` is at the 300-line cap; new CI policy tests go in a sibling file.

## Tests of code on Effect platform services (PR 2a, December 2026)

- `vi.mock('node:fs')` and `vi.mock('node:child_process')` do not reach code on the platform services: override the installed services (`src/main/test-support/platform-file-system.ts`, `platform-doubles.ts`) and restore them, because reused workers keep installed services across files. Mock `adapters/platform/platform-info`, never `node:os`.
- `vi.useFakeTimers()` fakes `setImmediate`, which Effect's scheduler uses: fake only `setTimeout`/`clearTimeout` in tests of code on `runPlatformEffect`.
- A child script that imports main code installs the platform services itself and imports with `.ts` extensions; a component-tier harness that runs Host code imports `install-node-platform-services`.
- A letter-case test of real paths must run on the Node tier and guard with `skipIf(!temporaryVolumeIgnoresCase())` (`src/main/utils/__tests__/case-insensitive-volume-test-support.ts`); no-cheating accepts a `skipIf`/`runIf` only with a comment above it saying when it applies.
- GitHub's ubuntu runners trust every repository through a system `safe.directory = *`, so a test that needs Git's ownership refusal points `GIT_CONFIG_SYSTEM` and `GIT_CONFIG_GLOBAL` at an empty file and sets `GIT_CONFIG_COUNT=0` besides `GIT_TEST_ASSUME_DIFFERENT_OWNER` (Git 2.35.2+).
- On macOS, Node's directory `fs.watch` starts its FSEvents stream asynchronously and never reports a write made before it runs; a real-watch test writes again at each poll until the watch reports one.
- A script or Electron fixture that runs main code in its own process imports `src/main/install-node-platform-services` first; `scripts/__tests__/script-platform-services-install.unit.test.ts` fails one that does not.
- `pi-main-bundle:smoke` runs a real DuckDuckGo search; after a bot check DuckDuckGo refuses for 18 minutes, so a 'rate limited' failure is an outside flake: wait and rerun it alone.
- A test that a Run start "settles" or "waits" checks the call it waits on with `vi.waitFor` and gives settling seconds, not a 20 ms race: the start reads files, and a loaded pre-push run stalls them.
- `bun scripts/host-node-26-tests.ts` runs about 37 Host test files at once on Node 26, so a Host test with a single millisecond wait can pass alone on Bun and fail there: retry on the "still working" answer instead of waiting once.
- Never sync an Effect test on a wall-clock sleep: forked fibers cross several `setImmediate` turns (fork, permit, timeout race), so a 10 ms timer loses on a loaded machine; wait on a Deferred the awaited step completes.
- Sort a multi-entry `readdir` listing before comparing it: ext4 lists in hash order with a per-file-system seed and APFS in name order, so an unsorted comparison passes on macOS and by chance on Linux CI.
- Wait on events, not short timers, in tests that race real I/O under load: a stalled fake reports when it is reached (`readStalled`); a real-watch test writes until the watch reports, then waits for the read it started.
- A test that waits for a retrying call to try again lets the call wait with no deadline and ends the wait itself (for example by removing the lock's holder); a call with a short deadline gives up under load before its next try.
- A local test failing at about 650000 or 900000 ms is a run the Mac's maintenance sleep froze (`pmset -g log`: "Maintenance Sleep … 903 secs"), not a leaked fake clock; `caffeinate -is` does not wake a run started in a DarkWake window. Rerun awake before looking for a leak.
- Fake only the timers a test needs (`toFake: ['setTimeout', 'clearTimeout']`): in a reused Bun worker, a test that faked `setInterval` (the `vi.useFakeTimers` default) stalled a later file's `fs.watch` for about a minute under load (observed in PR #663's 40-at-once stress runs: 26/40 pass with all timers faked, 40/40 with only `setTimeout`; the stalling interval was not found).
- Under `bun --bun`, `node` on the PATH is Bun (a link in `/private/tmp/bun-node-*`); a test that needs Node.js takes the first `node` that is not `process.execPath`. A process with an open macOS watch was observed (PR #663 stress runs, 40 children at once) to exit only after seconds on Node.js and over a minute on Bun under load, apparently while `fseventsd` stops each watch in turn, so test that a watch does not hold a process through `process.getActiveResourcesInfo()` on Node.js, not by timing its exit.
