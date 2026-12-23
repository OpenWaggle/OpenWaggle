# OpenWaggle Verification Matrix

Run the narrowest meaningful static checks while you work. Tests are not on that list: the pre-push hook runs the unit tests a change needs and CI runs every tier (ADR 0099).

## Who runs which tests

| Who | What runs | When |
| --- | --- | --- |
| An agent | `bun run check:changed` after each round of edits, `bun run typecheck` before handing off | while it works |
| An agent, optionally | the one test file it is writing, or the one a hook or CI reported failing, alone: `bun --bun vitest run -c vitest.unit.config.ts <file> --maxWorkers=1` | while it writes or fixes that test |
| The pre-push hook | `bun run verify`: the static checks and the unit tests the changed files need | on every push of a feature branch |
| CI | every tier on the pushed commit | on every pull request and push to `main` |

An agent does not run test tiers (`test:unit`, `test:integration`, `test:component`, `test:node-runtime`, `test`) or `verify` on top of the hook, before a handoff or before a push. Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing. A change committed but not pushed reports "tests run on push and in CI". The commands in this file that run tests say what each tier covers and how to reproduce a CI failure by hand; they are not steps for an agent to add.

## The check runner

`check`, `verify`, `lint`, `check:fast`, `check:changed` and `typecheck` all run `scripts/check/run.ts`, which runs the step graph declared in `scripts/check/steps.ts` in parallel. A green run prints one line; a failed step prints its `file:line:col` findings, a `fix:` hint and its log. Every step's full output is in `.tmp/check/<step>.log` and the timings are in `.tmp/check/report.json`.

```bash
bun run check:changed                        # format, lint, standards on files changed vs origin/main
bun scripts/check/run.ts --only lint,typecheck   # chosen steps and their dependencies
bun scripts/check/run.ts --list              # the check gate's steps (verify --list for verify)
```

Run `bun run check:changed` after each edit (a few seconds). The pre-push hook runs `bun run verify`; do not run it by hand. Package builds are cached in `.tmp/check/cache.json` by their inputs; `--no-cache` rebuilds them. `CHECK_CONCURRENCY` or `--concurrency n` caps parallel steps (default: half the cores); cap it when the machine is busy.

## Pre-Push Baseline

```bash
bun run verify
```

`bun run verify` is the pre-push contract: conventional-commit policy against the `origin/main` merge base, typecheck, format, lint, repository standards, no-cheating, and the unit tests affected by the files changed since that merge base, committed or not (`scripts/check/affected-unit-tests.ts`). The husky pre-push hook runs it for every feature-branch push, so an agent never runs it by hand.

Every changed file, deletions included, goes to Vitest's module graph, as `vitest related` does, literal dynamic imports such as `import('./x')` included; Vitest runs the whole tier itself when a `package.json`, the tier config, a file the config imports or a setup file changed. The step also adds the unit test files that name a changed file: their source text holds its full repository path (`scripts/install.sh`, `src/renderer/index.html`) not followed by more of a path (`README.mdx`, `install.sh.bak`), anywhere for a path of two segments or more and at the start of a path for a root file (`./README.md` and `${root}/README.md` count, `fixtures/x/README.md` does not), or holds one of its ancestor directories of two segments or more as a whole quoted literal (`'.github/workflows'`, `'website/public/screenshots'`). A test that reads a file from disk names it that way (`.agents/standards.md`, Testing), and the module graph does not see the read. The basename and one-segment directories do not count, since every `package.json` would select 91 test files and every `README.md` 39. Over the 1,651 tracked files at `48a7e6927` left after removing TypeScript under `src/` and `packages/`, files whose name marks a test (`*.test.ts`, `*.test.tsx`, `*.spec.*`), and `bun.lock`, `bunfig.toml` and `patches/` (which run the whole tier), the full path alone selects 0.31 test files per changed file, and 1.24 with the directory literals. The step runs the whole tier when there is no merge base (no `origin/main`) or `bun.lock`, `bunfig.toml` or `patches/` changed, and runs nothing, a pass, when no file changed. `bun --bun scripts/check/affected-unit-tests.ts --list [<file>...]` prints the files a change would run without running them: for `scripts/install.sh`, `scripts/__tests__/quick-installer-download-retry.unit.test.ts` and `.agents/memory/release-and-ci.md` it is 13 files, where the old rule, every unit test under `scripts/`, ran 338.

A push misses a test that finds the files it reads by a glob, by a one-segment directory or by a path built from parts (`path.join('scripts', 'install.sh')`), a root file named inside a URL (`.../blob/main/README.md`) or after a directory and `../` (`scripts/../README.md`), a module loaded through a computed import specifier (`import(variable)`, `vi.importActual(variable)`), which the module graph does not follow, and a failure that shows only next to files the run left out. CI runs every tier on the pushed commit and catches them. `bun run test:unit` is still the whole tier, and a push to `main` still runs every tier (`prepush:main`).

When the hook's tests fail, the push stops. Fix the code, or the test when the test is wrong, and push again; the hook runs them again. Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing, so re-running the failing file while you fix it is optional. Do not run the tier or `verify` to check the fix.

## Git Hooks And Agent Guardrails

Husky runs three hooks (`.husky/`, logic in `scripts/git-hooks/`):

- `pre-commit` formats the staged files with oxfmt and restages them. A file that also has unstaged changes is left alone and named.
- `commit-msg` rejects a subject that is not a Conventional Commit (`scripts/check-conventional-commits.ts --message-file`).
- `pre-push` refuses a push that drops commits from a remote ref outside `refs/heads/ow/`, with no prompt or override, then runs `bun run verify` (`prepush:main` for a push to `main`). Opening or readying a PR is not gated.

The project Pi extension `.pi/extensions/git-guardrails.ts` (`scripts/agent-guardrails/`) blocks agents, without a prompt, from skipping the hooks (`--no-verify`, `git commit -n`, `HUSKY=0`, `core.hooksPath` changes by `git config`, `git -c` or `GIT_CONFIG_*`, editing `.git/config` or `.husky/_`, removing or emptying a hook script) and from force pushing. The one force push it allows is a lease push naming the expected sha of an agent's own `ow/*` PR branch, replayed onto main (git-guardrails skill). It reads compound commands, wrappers, nested shells and here-documents; a script piped into a shell is blocked because it cannot be read. When a hook fails, fix what it reports; if the cause is outside the task, stop and report it.

## Fallow And React Doctor

```bash
bun run check:fallow        # fallow dead-code + dupes, fails on any finding
bun run check:react-doctor  # react-doctor, fails on warnings and errors
```

Both are required steps of `check` (the CI Typecheck & Lint job). Fix findings in code. A verified false positive gets a `.fallowrc.jsonc` or `doctor.config.ts` entry scoped to the file and rule, with a comment giving the reason; never a `fallow-ignore` or other suppression comment. `fallow health` is advisory.

## No-Cheating Check

```bash
bun run check:no-cheating                    # against the merge base with origin/main
bun scripts/check-no-cheating.ts --base <ref>
```

The `no-cheating` step of `check` and `verify` (so CI and pre-push) compares the working tree, committed or not, with the merge base with `origin/main` and fails a change that checks less. It never prompts, prints nothing when clean, and prints one `file:line [no-cheating/<kind>] message` line per finding (`scripts/no-cheating/`). The "No cheating" section of `.agents/standards.md` lists the kinds. Moving files to a stricter project, a new reference, a stricter `extends` and excluded build outputs pass the tsconfig comparison (`scripts/tsconfig-strictness/`). The route tree and `bun.lock` are not checked as generated files: every renderer build rewrites the route tree, and Bun cannot compare a lockfile with a fresh resolution offline.

In CI a missing `origin/main` fails the step instead of comparing with `HEAD`; the Typecheck & Lint job checks out with `fetch-depth: 0`. Measured at load average 11 to 15 on 14 cores against a merge base 2,114 files back: 1.0 to 1.6 s for the step (0.3 s with nothing changed). The tsconfig comparison parses every reachable project twice through TypeScript 7's config API and caches each side by config and file-list hash in `node_modules/.cache/openwaggle/`, and runs only when a tsconfig changed.

## CI Gate Tiers

CI is not tiered behind a merge queue (ADR 0033 refines ADR 0029). Pull requests and pushes to `main` run the same gate; there is no Electron E2E and no merge queue:

- **Per-PR / per-push gate:** Commit Policy, Typecheck & Lint, Unit Tests, Integration & Component Tests, Integration Tests (2/2), Node Integration Tests (1/2), Node Integration Tests (2/2), MCP Conformance, plus the always-present Package Release Gate that aggregates them. The `main` ruleset also requires `license/cla`, the CLA Assistant status check (ADR 0067). A PR that changes packages also runs the Package Consumer Rehearsal (`bun run package:smoke` with npm, pnpm, Yarn and Bun on Node 22.19.0), and one that changes the website or docs runs the Website & Docs Rehearsal; a full-tier dispatch runs both.
- **Performance Gate (per PR, advisory, not required):** `.github/workflows/perf-gate.yml`, below in "Performance Gate".
- **Session Performance workflow (manual/dispatch):** `bun run benchmark:session-release` validates the pinned embedding model's warm query latency and multilingual recall on the copy `bun run prepare:semantic-model` fetches into `build/` (no package ships the model any more; the app downloads it on first use), the exact 100,000-Session vector index, and the 100,000-Session/10,000,000-message reference corpus. `bun run benchmark:session-performance` remains the faster local 1,000,000-message development check.
- **Nightly canary (non-gating):** `.github/workflows/nightly.yml` builds and runs `packaged-app:smoke` on macOS/Linux/Windows, and runs the syntax performance benchmark on macOS. It never blocks a merge.
- **Helper workflows (gate nothing):** `.github/workflows/rerun-unstarted-jobs.yml` reruns a Nightly or Release job that GitHub cancelled because no hosted runner picked it up, ten minutes later and twice at most. `.github/workflows/release-pr-update.yml` merges `main` into the open app release PR and package release PR on every push to `main`, so that neither can be merged stale, and starts the held CI run of the package release PR's new head (ADR 0033). Their steps are tested against a mocked `gh` (`scripts/__tests__/rerun-unstarted-jobs-workflow.unit.test.ts`, `release-pr-update*.unit.test.ts`); a change to either runs on GitHub only once it is on `main`, and the second's re-run of a package release PR's held run had not run there by 18 December 2026 (its update of that PR had, on #646).

Pushes to `main` run the same checks as a PR (the path-scoped `changes` job is skipped on push, which the gate tolerates).

### Windows native diagnostics

Normal native preparation probes the same automatic backend selection as the app,
plus bundled ConPTY. It retains the full identity, I/O, containment, resource-drain,
and exact 256 KiB final-output checks. It does not force legacy WinPTY on modern
Windows. If an older host selects WinPTY and loses output, preparation still fails.

The manual `windows-terminal-diagnostics.yml` workflow accepts an exact `head_sha`,
`runtime` (`electron` or `node`), and `profile` (`runtime` or `all-backends`). It runs
only native preparation/probes and retains diagnostic
logs. `all-backends` forces system ConPTY, bundled ConPTY, and WinPTY through the same
assertions. WinPTY currently fails the burst check because its 3,000-row console
screen buffer loses the beginning before scraping. Do not treat a green runtime
profile as proof of lossless WinPTY support.

This follows T3 Code's separation of ordinary CI from manual Windows investigation,
and its test strategy: OpenWaggle no longer runs Electron E2E in CI at all
(ADR 0033), relying on unit + integration + MCP conformance, with the manual
Windows diagnostics workflow for native investigation. The reference is T3 Code commit
`b1e223e2b0d87124883b1410ab52dd6a1338e40d`, specifically
`apps/server/src/terminal/NodePtyAdapter.ts` and `.github/workflows/windows-tests.yml`.

## Performance Gate

The `Performance Gate` check makes performance regressions visible on a pull request, so they get a look and a faster way to build the same thing (`.github/workflows/perf-gate.yml`, `scripts/perf-gate/`). It is advisory: not a required check and not part of the merge ruleset, so it never blocks a merge. A red check is a budget over main's, for the maintainer to read. It has two halves.

- **Budgets.** `performance/perf-budgets.json` holds deterministic measurements: the runtime package closure (packages, files, bytes), the boot shim and the main bundle each process loads at startup, main startup modules, worker, preload and renderer asset sizes, the renderer entry, what `index.html` loads at boot, the chat surface and the syntax and editor workers, renderer requests and chunks before chat is ready, PowerShell calls the Host makes at a Windows start, and the Session data a 3,000-Session project and a 2,000-message Session move (bytes, rows, SQLite statements, `listSessionsByIds` batches). The `perf-budgets` check step (required, in `bun run check`) fails when the file differs from the measurement, up or down: run `bun run perf:budgets:update` and commit the file, with no constant to edit and no maintainer. The build it measures uses one dev slug (`PERF_BUILD_ENV`, `scripts/perf-gate/build-metrics.ts`), since a dev build names its branch in the bundle. These are the only measurements that can fail the check: it goes red when a value is higher than main's, a metric is removed or a quantum is coarser, unless a maintainer added `perf-budget-increase`. The `dependency-bump` skill adds it itself, under the maintainer's account, once the size fixes it lists failed without a regression. On a pull request "main's" is the main GitHub merged it into (the first parent of its merge ref), not the base of its last push, so a budget main raised since then is not counted as the pull request's (#638).
- **Timings.** The merge base and the head are built and launched unpackaged on one ubuntu-24.04 runner under xvfb. One warm-up each, then 10 interleaved A/B pairs. It measures cold and warm window, backend and chat ready, IPC calls until chat ready, and RSS by process type at idle and after a fake-provider turn. A metric regresses when the median of its paired differences is over the larger of a relative and an absolute limit (`performance/perf-gate/thresholds.json`, main's copy). These are noisy, so they are reported only and never fail the check: the report highlights a regression, a metric the head stopped measuring and a readiness timing neither side measured, names a loosened threshold, and says plainly when the timings cannot be judged (fewer base and head samples paired by order than main's `pairs`) or are unavailable (a build, the measurement or the timing job failed, timed out or was cancelled). The timing job never shows a red check of its own: its steps continue on error and it passes the gate a `status` output. The job takes about 11 minutes.

The label counts only when a user with the admin or maintain role added it last, after the run's first attempt began: add the label, then re-run the failed job. A label added before a push does not count for it: after a new push the maintainer removes the label and adds it again. A change to only `docs/`, `website/`, `.agents/` or root Markdown skips the timings, and the check still reports success.

Reading the report: the job summary and the PR comment (`perf-report.yml`, rendered by main's reporter; the gate run posts it itself while main has no reporter) list changed rows first. Each budget increase names the metric, old -> new and the fix; each highlighted timing its medians and samples. Reproduce locally:

```bash
bun run perf:budgets:update      # rebuild, re-measure, rewrite performance/perf-budgets.json
bun scripts/perf-gate/budgets.ts check
bun run perf:ab                  # build the merge base in .tmp/perf-gate/base, A/B it against HEAD
bun run perf:ab --base <ref> --pairs 4
```

`perf:ab` measures and stops only the processes its own launches started, so shells, an editor and tests can work in the checkout while it runs. It builds the checkout first (`bun run build`), so quit the checkout's development app before it. Local A/B numbers only compare with each other. The thresholds were set on GitHub's runners (`.agents/memory/performance.md`). macOS and Windows timings run nightly against main in `bench-electron.yml` and gate nothing.

## Baseline Static Checks

```bash
bun run typecheck
bun run lint
bun run check
```

`bun run check` runs typecheck plus the full static verification (installer script, contrast, Pi runtime alignment, the provenance downgrade check, format, lint, renderer bundle checks, performance budgets file, package release validation, API snapshots, package docs, package smoke). The renderer bundle checks (`bun run check:renderer-bundle`) runs `electron-vite build`, `scripts/check-syntax-bundle.ts`, `bun run check:main-bundle`, `bun run check:preload-bundle` (each preload one file that loads only what a sandboxed preload can require), and `bun run check:renderer-csp` (the built page holds no inline script and loads the startup script the build wrote beside it), so a deferred asset in the initial graph or a startup that loads a lazy external fails the required Typecheck & Lint job on the PR instead of failing the release build after the version PR merges. Those scripts hold no size limits: the bundle sizes are metrics in `performance/perf-budgets.json`, and the `perf-budgets` step fails only when the file differs from the measurement. Its fix is always `bun run perf:budgets:update` and a commit of the file; growth over main's shows on the advisory Performance Gate. Typecheck is one pass over the node, web and renderer-test projects with the renderer-test exemption ratchet (`scripts/check/typecheck.ts`): `bun check -b` locally and in CI (tsc only emits declarations). Lint runs the oxfmt format check, the type-aware lint config (`oxlint.config.mts`) through a pinned Bun canary `bun lint` (`scripts/lint.ts`; `bun run lint:oxlint` runs the same config through oxlint), and the repository-standards and instruction-reference checks. Each prints one `file:line:col rule message` line per finding. CI runs the check gate through `scripts/check/output-budget.ts`, which fails a green run that prints more o200k tokens than `scripts/check/output-budget.json` allows, and publishes the step times to the job summary. `bun run check:react-compiler` (part of `bun run check`) recompiles `features/chat` and `features/composer` with the React Compiler the build uses and fails on any function it leaves uncompiled; the build itself never fails on one (`panicThreshold: 'none'`).

`bun run check:dependency-pins` fails a new or changed pin behind npm's `latest` that has no `DEPENDENCIES.md` line, a GitHub commit pin without its line, and a line whose pin no manifest uses.

`bun run check:provenance` reads npm registry metadata for every package in `bun.lock`. Its answers are cached under `node_modules/.cache/openwaggle`, so only the first run, or a run after a lockfile change, needs the network.

## Test Tiers

```bash
bun run test:unit
bun run test:integration
bun run test:component
bun run test
bun run test:coverage
```

CI runs these, and an agent does not ("Who runs which tests" above). Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing.

The test scripts run Vitest on the Bun runtime (`bun --bun vitest`, ADR 0064), so a single-file run is `bun --bun vitest run -c vitest.unit.config.ts <file> --maxWorkers=1`. A plain `vitest` runs the same tests on Node, which is not what the tiers run. `.agents/memory/testing.md` lists the Bun differences the tier configs absorb.

The main process, preload, `src/shared` and the packages ship on Electron's Node.js, and the trusted main network guard and the `fs` and `child_process` paths behave differently there than on Bun. `bun run test:node-runtime` runs their unit tests (`src/main`, `src/preload`, `src/shared`, `packages`) on Node.js 24 through `node node_modules/vitest/vitest.mjs`, with the same unit config, plus the `scripts/__tests__` tests of every script a workflow runs under plain `node` (`scripts/node-runtime-tests.ts` reads them from the workflows). The Unit Tests CI job runs it after `bun run test:unit` as `bun run test:node-runtime:raw`, since `test:unit` already built the native modules for Node. `bun run test:node-runtime:integration:raw` does the same for the `src/main` integration tests and those scripts' integration tests (child processes, SQLite, node-pty, worker threads, files); the Node Integration Tests job runs it after `bun run prepare:native:node`, beside the Integration & Component Tests job. Both run on Node.js 24.23.0 only. Until the desktop app moves to Electron 46, whose Node is 26, only the Session Host's own tests run on Node.js 26.15.0 too (ADR 0090): Unit Tests builds the app once and runs `bun scripts/host-node-smoke.ts "$(command -v node)"` (`out/main/host-boot.js` starts `host-main.js` with the compile cache, answers its probe, exits 0 on SIGTERM and leaves a cache) and `bun scripts/host-node-smoke.ts --electron-as-node` (the same entry on the installed Electron run as Node), then sets up Node.js 26.15.0, builds the natives for its ABI with `bun run prepare:native:node`, and runs `bun scripts/host-node-26-tests.ts`, the Host test files that script lists, the smoke again, and `bun scripts/standalone-cli-smoke.ts "$(command -v node)"`: the standalone build's `openwaggle` (`out/main/cli-boot.js`, ADR 0095) answers `--version` and `status`, starts a Host with `host start`, lists Sessions, stops it, and runs `host run` past the orphan deadline until SIGTERM ends it with 0. A change to the CI workflow's steps also changes `CI_WORKFLOW_AST_CONTRACT` in `scripts/package-release-validator-workflow-structure.ts`. `host-node-26-tests.unit.test.ts` fails when a test of `adapters/node-host`, `adapters/secrets`, `host-shell` or of a Host file the script names is not listed. CI runs `bun scripts/host-node-26-tests.ts` (Host entry, standalone build commands, adapters, secrets, desktop relay, AppImage launcher), `test:node-runtime` (`src/main/extensions/`, the egress guard, process spawning, file handling) and the Node integration set (child processes, SQLite, node-pty, worker threads) on every pull request; run one by hand only to reproduce a failure CI reported. Locally the Node integration set (1,227 tests in 309 files) took 9.5 minutes with `--maxWorkers=4`, and 19.6 minutes at a load average over 10; on the 4-vCPU CI runner it takes 8 to 13 minutes, depending on the runner's CPU. In one job after the Bun integration and component tiers, the three took 16 to 26 minutes and passed the job's 25-minute timeout on the slowest CPUs, so they run in two jobs.

Every Vitest config runs its tests in `Pacific/Kiritimati` (UTC+14), whatever the machine's zone, so a test that confuses local and UTC days fails everywhere, not only far from UTC. The nightly workflow runs the unit tier again in `America/Adak`; reproduce it with `OPENWAGGLE_TEST_TIME_ZONE=America/Adak bun run test:unit` (a plain `TZ=...` no longer reaches the tests). Build test dates from local parts (`new Date(2026, 9, 14, 0, 30)`) when a test means a local time, and stub `TZ` in the test when it needs one zone.

Component hooks keep Vitest's 10 s deadline. Import a large module graph once in a `beforeAll` with `COLD_IMPORT_TIMEOUT_MS` (`src/renderer/src/test-utils/cold-import.ts`), never in a `beforeEach`; `scripts/test-support/cold-import-hooks.ts` fails the unit tier otherwise.

The pre-push hook runs the unit tests a branch affects, hundreds of files when a widely imported module changes, on a machine other agents load too, so keep the unit tier in-process and cheap. A test that spawns many real child processes, or needs seconds of CPU (hundreds of thousands of SQLite rows, hundreds of image encodes), belongs in `*.integration.test.ts`. Examples are real `git` repositories and the profile-credential owned-file helper. Process start-up under parallel load makes such tests time out in `bun run verify` even though they pass alone.

## Renderer Work

For any `src/renderer/` change:

```bash
bun run lint
bun run check:react-doctor
```

React Doctor fails on warnings as well as errors; see Fallow And React Doctor above. CI runs the component tier.

## Electron / IPC / Preload Work

For renderer interaction, preload, IPC, or main-process behavior that affects the UI:

```bash
bun run dev:debug
```

Then load `.agents/skills/electron-qa/SKILL.md` and verify through the real Electron app on the CDP port the launcher prints (9223 to 9225):

- app page is reachable
- `window.api` exists
- target interaction works
- screenshot or DOM snapshot confirms behavior
- console errors are checked

## Pi Runtime Work

For Pi adapter, provider/auth/model, MCP, resource loading, session projection, compaction, active-run, or tool-event changes:

```bash
bun run check
```

Also load `.agents/skills/pi-integration/SKILL.md`, and write or update the tests around the touched adapter, projection or service. The pre-push hook runs the unit tests they affect and CI runs the unit and integration tiers.

## Native / Packaged Electron Work

For native modules or packaged-only regressions:

```bash
bun run prepare:native:node
bun run prepare:native:electron
bun run build
bun run build:mac
```

Packaged regressions require packaged-app QA, not only dev-mode validation.

## Packaged app validation

There is no Electron E2E suite (ADR 0033). Per-PR gating relies on unit + integration + component + MCP conformance. For the real packaged app:

```bash
bun run build                      # production bundle
bun run packaged-app:smoke         # asar shape, native load probe, and every main worker entry started from app.asar
```

The nightly canary (`.github/workflows/nightly.yml`) runs this build + smoke on macOS/Linux/Windows as a non-gating signal. For UI-visible behavior use `bun run dev:debug` with `.agents/skills/electron-qa/SKILL.md`. Renderer boot, CSP, visual pixels, and timing budgets are no longer checked in CI — validate them locally/manually when the change touches them.
## Release Work

For publishable package work, `bun run check` should include package import-boundary checks and package API snapshot checks. Snapshot drift must be fixed by either correcting the public API change or intentionally updating the committed package API snapshot in the same PR.

Load `.agents/skills/release/SKILL.md` before release/version/update-track work.

Before publishing a release, verify from the exact CI artifacts whenever possible. Post-publish installer checks are too late to prevent shipping broken installers.
