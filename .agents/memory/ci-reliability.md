# CI reliability and timing

Measured causes of red and slow runs, from the December 2026 audit of 2,495 runs (15 October to
16 December 2026): macOS runner capacity, the nightly canary's failure streak, release first-try
rate, flaky tests, per-job timings, and why merging needs an updated branch.
Load when a nightly, release or CI run is red or slow, before changing a runner, a cache, a
required check or the `main` ruleset. `release-and-ci.md` holds the release mechanics.

## macOS arm64 runner capacity

GitHub cancels a job that waited about 15 minutes for a hosted macOS arm64 runner ("The job was
not acquired by Runner of type hosted even after multiple attempts"). The job has no steps and no
log; the annotation is the only evidence (`gh api repos/<repo>/check-runs/<job>/annotations`).

- From 1 to 15 December 2026 it hit 11 of 46 attempted macOS arm64 jobs (24%): 6 of 26 on
  `macos-15`, 5 of 20 on `macos-latest`. From 10 to 30 November it was 6 of 49 and 2 of 51. The
  image does not matter: `v1.0.0-beta.55`'s `Build macOS` was cancelled on `macos-15` six days
  after the installer check moved there for this reason.
- All 19 cancellations since 10 November started between 11:38 and 23:59 UTC. Scheduled
  workflows land in that window because GitHub starts them hours after their cron time: of
  Nightly's 25 scheduled runs from 20 November to 16 December (`17 4 * * *`), 22 started
  between 12:38 and 22:42 UTC, and 2 and 15 December had no run.
- Until 16 December a release acquired a macOS runner twice (`build-macos`, then the macOS leg
  of `verify-installers`), so at 24% per job about 4 in 10 releases needed a manual rerun:
  beta.38, beta.44, beta.53 and beta.55 did (beta.55 was published 15 hours after its merge).
  Three of their five cancelled jobs were the installer check, whose own step takes 18 seconds.
  `build-macos` now runs that check on `dist/` before the upload, and
  `app-release-macos-installer-check.unit.test.ts` keeps `build-macos` the only macOS job.
- `rerun-unstarted-jobs.yml` reruns such a job for Nightly and Release, after ten minutes, twice
  at most. It matches the annotation text, so a retired image ("The configuration … is not
  supported") is not rerun. The maintainer added Release on 16 December.

## The nightly canary's 13-night streak (December 2026)

Every scheduled Nightly from 1 to 14 December failed in `Packaged canary Windows` at
`Smoke development app startup` with `Error: Failed to get 'userData' path`. One cause: #534
(30 November, shipped in beta.50) made `configureAppStoragePaths` call `app.getPath('userData')`
even with `OPENWAGGLE_USER_DATA_DIR` set, and Electron throws on Windows when the home folder
has no `AppData\Roaming`, as the smoke's scratch home does. #621 (15 December) fixed it and the
next scheduled run passed. The canary caught it the first night; the fix took 14 days because
the canary gates nothing, tells nobody, and no pull request runs that path on Windows. The issue
(#579) was opened on 4 December by an agent that hit the error during other QA, not from the
red canary, and waited in `needs-triage` for 11 days. The macOS leg failed in
the same period for capacity (four runs) and once on the syntax budget. Electron Bench's
`Nightly A/B win32-x64` failed ten times for the same error, and keeps failing until its base
(`main` 24 hours earlier) contains #621 too.

## Release first-try rate

26 of 38 publication runs passed on the first attempt (13 of 13 before 2 November, 13 of 25
after). The 12 others, by first cause: macOS capacity (4), the retired `macos-14` image
(beta.33 to beta.35), a missing or expired Apple developer agreement that notarytool reports as
HTTP 403 (beta.40 to beta.42, five attempts), stapler losing its connection (beta.36), and the
Windows installer check's CLI timing out at 30 s (beta.31). Two more causes hit a run that had
already failed: Electron's download answering 504 during the build (beta.35) and EBUSY in the
Windows installer check (beta.42, fixed by #472). The tag is pushed before the builds, so
beta.33, 34, 35, 40 and 41 are tags with no release. Nothing checks the Apple account before
the tag. Since 16 December `scripts/macos-build-failure.ts` puts that 403 on the run page with
its fix (sign the agreement, then **Re-run failed jobs** on the same run); the maintainer chose
that over a daily account check, and chose no new alerting for red runs (GitHub's email stays).

A `release.yml` run for an ordinary push takes 15.6 minutes (median of 154) because it watches
the release PR's CI, which runs the whole app suite on a tree that differs from `main` by
`package.json` and `CHANGELOG.md`. Six of its eight failures were that CI run not passing, four
of them on a test listed below as flaky.

## Bot pull request runs that show as failed with no jobs

A push to the release PR by `github-actions[bot]` creates `pull_request` runs in
`action_required`. `release.yml` reruns CI's; the others (and CI's for a head that a later sync
replaced) wait for approval and turn into `failure` with zero jobs when the PR merges: 46 CI
runs since 15 October and 95 Performance Gate runs since 15 November. Count a run as failed
only when it has jobs.

## Flaky tests seen on `main` or on unrelated branches

Ordered by last sighting; each failed on a commit that passed on a rerun, on `main`, or on two
unrelated branches.

- `cli-shim-mutation-races.unit.test.ts`, "does not follow or clean up a hostile pending-name symlink" (28 December, PR #746 CI run 52321530545, job 161817370344): 60 s timeout plus two GC-closed `FileHandle` unhandled errors (`.local/bin` and `shim.pending`) and a leftover `openwaggle-cli-shim-* (shim.pending)` temp dir. A product race, not the test: `runManagedShimMutationInternal` (`src/main/services/cli-shim-mutation-runner.ts`) awaited `validateCommandDirectory` after spawning `cli-shim-mutation-entry.ts` before `waitForMutationMarker` subscribed to `stdout`/`close`/`error`; when the helper failed `O_EXCL` on the hostile symlink and exited 74 before `validateCommandDirectory` settled, `waitForMutationMarker` missed `close` and hung until timeout so `finally` never closed its handles or removed `workingRoot`. Fixed with `createValidatedChildMarkers` (`src/main/utils/validated-child-process.ts`) subscribed synchronously at spawn; delaying `FileSystem.stat` on `.local/bin` by 500 ms reproduced the exact timeout, GC handle errors and leftover dir on every run.
- `standalone-update-flock.integration.test.ts`, "lets go when openwaggle update ends, even with a Host it started still running" (24 December, PR #746 CI run 51609678697, failing Release run 51609531858): `expect(running(host)).toBe(true)` received `false`. Fixed in the test: `system.exec` runs through Effect's `NodeChildProcessSpawner`, which spawns POSIX commands detached and sends `SIGTERM` to `-pid(sh)` in its scope finalizer even on exit 0; `setsid -f` returned before its child finished `setsid(2)`, so under load the finalizer killed the child before it left `sh`'s process group. The linger script now writes a ready marker that the launcher waits for before exiting (matching real `host start`).
- `terminal-process-shutdown-tree` "confirms a closed tty from exact pid absence" (23 December, local pre-push at load 22): a production bug, the absence proof was skipped once the snapshot budget ran out under load; fixed in `terminal-process-control.ts`; its cases now live in `terminal-process-shutdown-closed-tty.unit.test.ts`.
- `session-lines-atomic-write` `sessionFileState` (1 ms off, 21–23 December, local pre-push): the test floored a float mtime while the code truncates bigint nanoseconds; fixed by reading the bigint stat in the test.
- `gui-startup-host-draining` (leftover `models/transformers`, 22 December, local pre-push): fake timers fired the voice model download after teardown; fixed by #714's voice-model mock.
- `use-chat-panel-controller.retry.component.test.tsx` (17 December, `main` run 49999710099, #636):
  `afterUserMessageId` was `null`, not `failed-user`. Fixed on 17 December, in the test: the
  controller loads the Session's messages in a passive effect, so its first render has none, and
  the test pressed Retry right after rendering. A press handled on that first render gives the
  same `null` every time. The probe now shows Retry only once the transcript has the failed turn,
  as the error card does. A press that can land before an effect has run is a race, whatever the
  load.

- `workspace-handoff-submodule-limit.integration.test.ts` (15 December, `main` and a README
  PR): `applyWorkspaceHandoffSeed` resolved instead of refusing. Fixed on 16 December, and it was
  a product race, not the test: a stop signalled Git's filter before Git, and Git, seeing the
  filter die, wrote the file unfiltered and exited 0 (`git-process-tree.ts`, testing.md). With a
  1 ms gap between the two signals Git won 26 of 30 times; without an injected gap it did not
  reproduce on a Mac (0 of 500), so that CI hit this window is inferred.
- `session-embedding-model-files.unit.test.ts`, "starts a download … no sooner than the retry
  time" (2 and 14 December, both in the Node.js step): read `downloading` where it expected
  `offline`. Fixed on 16 December, in the test: an availability read starts `ensure()` without
  waiting for it, `ensure()` checks the disk before it reads the clock, and the test moved the
  clock after a fixed 20 ms. The test now awaits that `ensure()` call's refusal. A 30 ms delay on
  each file-size read reproduces it every time; without one it did not fail in 95 runs on a Mac.
  `session-embedding-model-background-download.unit.test.ts` had the same fixed waits and failed
  under the same delay, though never in CI; it waits on the first request or the `failed` state now.
- `chat-hive.test-harness.ts`, "Scheduled tasks a Chat's agent sets up" (5, 9 and 10 December,
  three branches): "Waited 10 seconds for the run fired now …". Fixed on 16 December, in the
  test, and it was the time of day, not load: the test's Launch was `daily 08:00 UTC`, a daily
  task fires up to 5 minutes early, and all three failing steps ran between 07:53 and 08:01 UTC.
  The scheduler fired the task itself, so `run-now` was refused as already running and the run
  count the test waited for never came. The schedule is now 12 hours from the test's clock
  (`dailyFarFromNow`), and a refused `run-now` throws at once. A fake `Date` at 07:59:30 UTC
  reproduces it in about half the runs. When a failure clusters at one hour, read the clock first.
- `profile-credential-owned-files.unit.test.ts` (16 November, 2 December on `main`,
  9 December, all in the Bun step): the symlink and FIFO cases reached the 60-second timeout.
  Fixed on 16 December, and it was a product hang, not the test: `releaseValidatedChild` waited
  for the helper's `ready` with `stdout.once('data')`, while the caller already collected stdout
  and validated first, so a `ready` that arrived early went to the caller's listener and parent
  and helper waited on each other for good (`validated-child-process.ts`, testing.md). A 1.5 s
  wait before the release makes three of the file's four tests hang without the fix.
- Not seen since 17 November: `cli-shim-service.unit.test.ts` (five branches and `main`),
  `PiSessionContinuationSetting.component.test.tsx`,
  `ChangeRequestComposerRecovery.component.test.tsx`.

## Where a CI run's time goes (run 49644572589, after #626)

Wall time 13.3 minutes; the longest job decides it. Node Integration Tests 776 s (tests 667 s),
Integration & Component Tests 696 s (integration 490 s, component 104 s), Unit Tests 405 s (Bun
184 s, Node.js 153 s), Typecheck & Lint 205 s (`check` 126 s), Commit Policy 73 s and
MCP Conformance 74 s (install 50 s each). Before #626 the Integration & Component job's median
was 19.3 minutes with a 25-minute timeout, which three runs reached on 14 and 15 December.

Bun's package cache made installs slower and is gone: restoring 1.1 GB took 25 to 40 s and
`bun install` then took 15 to 20 s, the time of an install from the registry (19 to 21 s in
`release.yml`'s Build Linux, 28 s for the whole action in `prepare-package-release`). On Windows
the action's median was 202 to 230 s against 166 s for `release.yml`'s uncached install.

## Pull requests merge without being up to date (decided 16 December 2026)

Until then the `main` ruleset set `strict_required_status_checks_policy: true`: 17 of the 30
pull requests merged before 16 December carry a merge of `main` (18 in all) or a force push (6),
each a full CI run. The rule entered the ruleset model on 26 August 2026 (`5a3b89db2`), before
the merge queue, and no ADR discussed it; ADR 0033 already listed "`main` can briefly go red from
a semantic conflict between two independently-green PRs" as accepted. It caught nothing in the
sample: of 20 updates of a green pull request onto newer `main` (2 to 15 December, 13 pull
requests), 18 were green after and 2 runs were cancelled by a newer push.

The maintainer turned it off (ADR 0033, last follow-up) and turned down a merge queue: it would
cost 8 to 13 minutes per merge and changes to the CI contract for a guarantee that had found
nothing. `REQUIRE_UP_TO_DATE_BRANCHES` in `scripts/package-release-bootstrap-model.ts` is the
setting; `package-release:bootstrap` reports a ruleset that still has the rule as pending.

The release PR is the exception, because `verify_release_commit` in `release.yml` builds the
merged release commit's files again from its parent. A stale release PR that merges fails that
check, `main` keeps the new version with no tag, and every later run waits for the tag. How long
a release PR stayed stale after a push to `main`: `release.yml` pushed its new head a median 35 s
later (p90 49 s, 41 pushes in December), but the prepare run holds the `release-prepare`
concurrency group while it watches CI, so a second push inside that watch waited 122, 180, 509
and 1,148 s, with the old head's green checks still standing. `release-pr-update.yml` closes
that: on every push to `main` it calls GitHub's update-branch on the open release PR, which
leaves a head without passing checks. A `release.yml` job started 3 to 4 s after its push and
reached its prepare step at 16 to 28 s, so the update lands first; `release.yml` tolerates losing
that race at its update-branch call, at either of its fetches and at either of its pushes, and a
head that moves during its CI watch; after three moved heads it stops and the next push to `main`
prepares the PR (`app-release-sync.integration.test.ts`, "with release-pr-update.yml updating the
branch"). A refused push is judged by `git ls-remote`, because the pull request shows a new head
seconds after the branch has it. Recovery from a stale merge: revert the
release commit, then dispatch the next version (docs/release-and-versioning.md, "A release PR
merged stale"; proven only against the mocked GitHub of `app-release-train.integration.test.ts`).

### The package release PR was a second exception, and it was missed (17 December 2026)

The first package release after the rule went off failed (#628, run 50070488713, three attempts):
"No exact successful release-candidate CI artifact exists for package-release-7cf1943c…".

- CI names the artifact after the tree of the Release Please PR's head (`215ccdd7…`).
  `package-release.yml` looks for the merged commit's tree (`7cf1943c…`). A squash merge gives the
  head's tree only when the PR holds all of `main`. #628 was 101 commits behind.
- The old rule had enforced that silently. The five package releases before (#409 to #565) merged
  0 commits behind with equal trees, three of them after **Update branch**.
- Merging `main` into #628's head locally gives `7cf1943c…`, and CI's plan for that head names the
  artifact the publish job wanted. Once the stale merge is on `main`, the plan for that tree has
  `has_release=false` (versions equal to `main`'s), so no run can attest it and the documented
  recovery dispatch cannot help. Recovery is a revert and a new release PR
  (docs/release-and-versioning.md, "A package release PR merged stale").
- The ruleset did block the merge, by accident: the three checks added the same morning never
  report on a head whose CI ran the older workflow. Auto-merge waited 22 minutes, and the merge
  then went through with the admin bypass (`gh api repos/<repo>/rulesets/rule-suites?ref=refs/heads/main`
  shows `result: bypass`). Nothing on the page said **Update branch** was the way out.
- `release-pr-update.yml` now updates this PR too, and starts its CI. A head pushed with
  GitHub's token gets a `pull_request` CI run that is held (`completed`/`action_required`), and
  only that run's checks count for the ruleset. The updater re-runs it with
  `POST actions/runs/<id>/rerun`, as `release.yml` does for the app release PR (those reruns
  show `attempt=2`, triggered by `github-actions[bot]`).
- A `workflow_dispatch` CI run does not unblock a pull request. The first version of the updater
  dispatched `ci.yml` for the head, as `package-release.yml` does. On #646 (18 December) that
  run passed with every required check name, `commits/<sha>/check-runs` listed them all, and
  the PR's `statusCheckRollup` still held two contexts (Cloudflare Pages, `license/cla`) with
  `mergeStateStatus: BLOCKED`. It became mergeable only after the held run 50265752220 was
  re-run. Earlier package release PRs hid this: #565's head was a person's **Update branch**
  merge, which gets a real run, and on #628 the maintainer approved the held run by hand. The
  dispatched run and the PR's run both attest `package-release-<tree>`, and publication takes the
  newest successful one.
- Two workflows write that branch, so the updater waits. `package-release.yml` has Release Please
  rebuild the branch, pushes the package docs on top and waits for that head. An update in the
  middle fails its push or its wait. The updater does nothing to the package branch while a
  `package-release.yml` push run is unfinished (up to 40 minutes, runs took 8 to 21 in late
  2026), and looks again right before it starts CI. On a package push this means two CI runs on
  one head, the dispatched one and the PR's; `package-release.yml` could re-run the held run
  instead of dispatching, which nobody has done yet.
- A shell function called as `f || failed=1` runs with `set -e` off. The first version read a
  failed `gh api` count as "CI already runs" and passed with no run started. Check every read in
  such a function, and test the read failing.

Two rules from this. Before removing a guard, list every workflow that publishes and ask what each
assumes about the merged commit; reading the one workflow that names the guard is not enough. And
a new required check strands every open pull request whose head predates the workflow that
reports it, so say in the same change how those pull requests get a new head.

Recovery of #628, 18 December: the `autorelease: pending` label came off, #644 reverted the
release commit, Package Release run 50265322273 failed at "version must increase" as planned,
and two minutes after the merge Release Please had opened #646 with the same three versions. A
`BEGIN_COMMIT_OVERRIDE` block with a `chore:` line in #644's body kept the revert out of the
package changelogs (release-please 17.6.1 reads the merged PR's body when it runs). #647 then
landed on `main`: updater run 50275647880 merged `main` into #646 with `GITHUB_TOKEN` (so
update-branch works on the Release Please branch), the held `pull_request` run 50275703974 was
listed 21 seconds after that updater run started, and the dispatched run passed without
unblocking the PR a second time. The maintainer started the held run by hand, #646 merged as
`7dcf3f06c` with its head's tree, and Package Release run 50280994040 published extension-sdk
0.3.3, extension-react 0.2.4 and pi-waggle 0.2.4. Not seen on GitHub yet: the updater's own
re-run of a held run (#648 merged a minute after #646, with no package release PR open).

A workflow command's properties are split on commas, so an `::error title=…` with a comma loses
everything after it (the runner keeps only pieces with `=`); the message after `::` may have
them. Keep commas and colons out of titles.

First run on `main`, 17 December, after #631 merged (`e40bcae16`): `release-pr-update.yml`
(run 49999710169) updated release PR #627 with `GITHUB_TOKEN`, including #631's own workflow
changes: its merge commit landed 11 s after the merge of #631 (7 s after the run was created).
`release.yml`'s prepare step (run 49999710153) began 30 s after the merge (26 s after its run was
created), fetched the already updated branch, pushed its release commit on top and reported the PR
ready after its CI watch, so the update landed first as measured and no fallback ran. On 25
December (run 51841272024 on #747), `release.yml` lost the race with `release-pr-update.yml`
(run 51841272143) at `update-branch` (HTTP 422 `expected head sha didn’t match current head ref.`),
and 252 ms later `gh pr view --json headRefOid` still returned the old SHA because PR metadata lags
seconds behind the Git branch ref. `release.yml` now checks `git ls-remote origin
"refs/heads/${RELEASE_BRANCH}"` on `update-branch` refusal, the same way `push_release_head` does,
before the polling loop waits for `gh pr view` to catch up (`app-release-sync.integration.test.ts`,
`wins-with-pr-lag`). Still not seen on GitHub: the conflict wording `release-pr-update.yml`
matches ("merge conflict") and the stale-merge recovery.

## Electron Bench Windows A/B `EBUSY` streak (16 to 26 December 2026)

Every scheduled `Electron Bench` run from 16 to 26 December failed in `Nightly A/B win32-x64` at
`ab-sample.ts`'s `finally` (`Error: EBUSY: resource busy or locked, rm 'D:\a\_temp\ab\0-base'`),
with three causes stacked together:

- On Windows, `launchWindowsHeadlessProcess` starts the Session Host via a short-lived PowerShell
  helper that exits immediately, so the Host's `ppid` is not the window and `AppProcessTracker`
  never saw it. `hostRunning` returned `false` at once after `host stop`, `killProcesses` left the
  Host running, and `fs.rmSync` hit `EBUSY` on open files in `0-base`. `ab-sample.ts` now also
  follows verified Session Host PIDs from the scratch profile's `logs/openwaggle-host-*.log` via
  `AppProcessTracker.followIfMatching`.
- `fs.rmSync` in `finally` ran with no retries and threw out of `finally`, masking real launch
  failures (including a 23 December `ReferenceError: process is not defined` in `mainModuleLoaded`
  when the inspector attached early on Windows), and `measureWithRetry` reused `0-base` instead of
  a fresh directory. `main-inspector.ts` now selects an execution context that exposes `process`,
  `mainModuleLoaded` reads `globalThis.process` safely, retries use a distinct attempt directory,
  and profile cleanup retries transient lock errors (`EBUSY`/`EPERM`/`EACCES`/`ENOTEMPTY`) and logs
  rather than throwing out of `finally`.

The ruleset change went live on 17 December. `package-release:bootstrap --execute` stops at its
npm login preflight (`npm whoami` 401) before the GitHub step, so the payload of
`createRulesetUpgradePayload` was applied with `gh api --method PUT .../rulesets/18939211` and
read back as compatible by `isCompatibleRuleset`. The same day the maintainer turned on GitHub's
"Automatically delete head branches" (`delete_branch_on_merge`), which nothing in the repository
manages.

The Performance Gate had the same staleness (#638, fixed 17 December): it judged a pull request's
merge ref, which GitHub builds on the latest main, against the budgets of the event's
`base.sha`, main at the pull request's last push. #637 changed no budget and still showed 13
raises, all of them #629's. Hidden while every branch had to be up to date, it showed as soon as
that rule went. The gate now reads main's budgets from the merge ref's first parent, falling back
to `base.sha` with a notice when the checkout is not the merge of the head
(`perf-gate-budget-base.integration.test.ts`).

Other decisions of the same day: no new alerting for red runs (GitHub's email stays; a Discord
message per red run was judged noise, an automatic issue not worth it); no test skip on the
release PR, whose CI run is now the only one that tests the exact release tree before it ships;
the tag stays before the builds, because that is what lets the next release go on after a failed
one.

## Integration tiers run as halves (16 December 2026)

Each integration tier is two jobs with Vitest's `--shard=<n>/2` (the Bun tier's 549 files split
275 and 274). The first Bun half shares `Integration & Component Tests` with the component
tests: that name was in the deployed ruleset, and a required check that stops reporting blocks
every open pull request until an admin edits the ruleset. Add jobs under new names and keep the
deployed ones reporting. The estimate was 13 minutes down to about 8; measure it on paired runs
(release-and-ci.md, "Node Integration Tests is its own job").

## Timeouts in the local pre-push under load (December 2026)

The pre-push hook ran the whole unit tier (2,887 files, 19,226 tests) on every feature push, and
CI then ran the same tier on the same commit. The Mac has 10 cores and several agent Sessions
push and test on it at once, at load averages of 15 to 84. Measured:

- Seven pushes of PR #631 in a row failed on a unit test the branch does not touch, each one
  over its wall-clock limit. On 16 December, at load 12 to 20, two pushes had failed the same way.
  One failed on `git-handler-stacked-destination-gates.unit.test.ts`, whose `beforeEach` went over
  its 60 s limit and took 0.6 s when run alone. The other failed on
  `sqlite-session-export-selected-path-cache`, a unit test at the time, which went over its 30 s
  limit and took 7.9 s when run alone, at a load nobody recorded.
- Alone, the SQLite test (250,128 inserted rows, about 11 CPU-seconds) took 16 s at load 26 and
  over 30 s at load 21. The backfill progress test (512 image captures, about 3.5 CPU-seconds,
  15 s limit) took 4 s and 12.7 s alone, minutes apart.
- A whole-tier hook run took 91 s at load 10 and 763 s at load 58.
- 175 CI runs on pull requests in 7 days, across 22 pull requests: about 25 pushes a day, each
  of which ran the whole tier locally first.
- Vitest's module graph named 341 of the 2,887 files as affected by #631's changes.

The maintainer's decisions:

- The hook's `bun run verify` runs only the unit tests affected by the files changed since the
  merge base with `origin/main` (`scripts/check/affected-unit-tests.ts`, `.agents/verification.md`
  "Pre-Push Baseline"); CI and `prepush:main` still run every tier. The step passes Vitest the
  changed files as `related` instead of using `--changed`, so it can add every `scripts/` unit test
  when a file the graph cannot see changes (a workflow, a doc). For #631 that is 597 files: 312
  from the graph plus the 285 under `scripts/`. Finding them took Vitest 2 to 18 s in the runs
  measured, and the whole `verify` took 49 s at load 9 to 14. Superseded by ADR 0099: the hook now
  adds only the unit tests that name a changed file (below, "Only the tests a change names").
- The SQLite and backfill tests above moved to the integration tier, which runs them on Bun and,
  under `src/main`, on Node in CI (testing.md has the rule: seconds of CPU means integration).
- `bun run pr:ready` runs `check` and `build` and no longer the tests (`scripts/pr/gate.ts`), with
  the per-file rerun of a failed tier and its four-worker cap removed: the hook runs the affected
  unit tests on each push and CI runs every tier on the pushed commit.
- No machine-wide queue for test runs: the maintainer does not want pushes waiting in line.

Check `uptime` before reading a pre-push timeout as a regression.

## Only the tests a change names (December 2026, ADR 0099)

The every-`scripts/`-test rule above made a push of 3 files (`scripts/install.sh`, its test and
a memory topic) run 338 test files and 3,701 tests in 12 minutes, at a load average that reached
365 while other worktrees ran their own tests, and agents ran tests again on top of the hook. The
maintainer's decisions (question 55, answer A, in the grilling for issue #622):

- Every changed file goes to Vitest's module graph, and the hook also adds the unit test files
  that name a changed file: their source holds its full repository path not followed by more of
  a path (`README.mdx` and `install.sh.bak` do not count), or one of its ancestor directories of
  two segments or more as a whole quoted literal (`'.github/workflows'`,
  `'website/public/screenshots'`). This applies to TypeScript under `src/`
  and `packages/` too. A path of two segments or more counts wherever it appears (`./x`,
  `${ROOT}/x`, a URL), so `tools/scripts/release.sh` also names `scripts/release.sh`. A root file
  such as `README.md` must also start a path (`../../README.md`, `${root}/README.md`, not
  `fixtures/x/README.md`). The push of `scripts/install.sh`,
  `scripts/__tests__/quick-installer-download-retry.unit.test.ts` and
  `.agents/memory/release-and-ci.md` now selects 13 files (`affected-unit-tests.ts --list
  <file>...` prints them).
- The basename does not count: over 2,122 files outside the graph and 3,250 unit test files it
  averaged 1.47 selected tests per file, with 91 for every `package.json` and 39 for every
  `README.md`. Measured again over the 1,651 tracked files at `48a7e6927` left after removing
  TypeScript under `src/` and `packages/`, files whose name marks a test (`*.test.ts`,
  `*.test.tsx`, `*.spec.*`), and `bun.lock`, `bunfig.toml` and `patches/` (which run the whole
  tier), the full path alone selects 0.31 per changed file and the directory literals bring it to
  1.24. Root `README.md` now selects 37 files, down from 39.
- A test that finds its files by a glob, by a one-segment directory (`'scripts'`) or by a path
  built from pieces is missed locally and caught in CI, and so is a root file named inside a URL
  (`.../blob/main/README.md`) or after a directory and `../` (`scripts/../README.md`). Tests name what they read by full path
  (`.agents/standards.md`, Testing).
- Agents run `check:changed` and `typecheck` only, and no tier or `verify` on top of the hook.
  Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a
  hook or CI reported failing. Unpushed work reports "tests run on push and in CI".
