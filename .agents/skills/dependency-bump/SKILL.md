---
name: dependency-bump
description: Dependency upgrades to latest, adapting breaking changes and dropping patches, through pr, ready and merge. Use on /dependency-bump or to bump or upgrade dependencies.
---

# Dependency bump

Move every dependency to its newest allowed release, adapt the code to breaking changes, drop the
patches the new releases make unneeded, and take the result through `pr`, `ready` and `babysit` to
a squash merge. An upgrade with a major impact on the codebase is split out and grilled with the
maintainer instead of merged.

The weekly Launch schedule "Weekly dependency bump" runs this skill. The maintainer can also run it by
hand. `docs/dependency-updates.md` is the policy: what is pinned, the supply-chain gates, and what to
check in an update. This skill does not restate it. Read it first, then `DEPENDENCIES.md`.

## Authority

The maintainer approved this flow on 2026-12-23, in the Session that wrote this skill (PR #718).
It applies only to the Session running this skill, and only to the PR it opens from its own
`ow/deps-YYYY-MM-DD` branch in that Session. Its reaches beyond that PR are reading earlier
Sessions of this schedule in step 2, and the `follow_up` below, which asks an earlier Session to
finish that Session's own PR. A Session that only runs `ready` or `babysit` gets none of it. The
Host still decides which `hive` actions a Session holds (`sessions:discover`, `sessions:read`,
`sessions:message`, `sessions:organize`); this approval grants none. Running this skill approves:

- upgrading, adding an override for, or removing dependencies and patches, under
  `docs/dependency-updates.md`;
- adding the exact `minimumReleaseAgeExcludes` entries that [Scope](#scope) allows;
- creating the `ow/deps-YYYY-MM-DD` branch, committing and pushing on it, and lease-pushing a
  replay of it onto `main` (git-guardrails skill);
- resolving a review thread on that PR after a fix or evidence closed it, or after `babysit`
  gave a bot's polish finding its one-line reply;
- adding, removing and re-adding the `perf-budget-increase` label, and re-running the
  Performance Gate, under [Performance budgets](#performance-budgets);
- squash-merging that PR under [Merge](#merge);
- sending a `hive` `follow_up` to an earlier, unarchived Session of this schedule so it finishes
  its own `ow/deps-*` PR;
- archiving its own Session at the end.

These override the matching rules of `AGENTS.md`, `ready` and `babysit` for that PR only.
Everything else in those skills applies. Never use `--admin`, a ruleset bypass, `--no-verify` or a
force push other than the lease push.

## Scope

Every dependency, with no exclusions:

| Where | How it moves |
|---|---|
| Root, `packages/*`, `tools/*` and `website` manifests, and both catalogs | Exact version edit, then `bun install` |
| Pi runtime catalog | `docs/pi-runtime-upgrades.md`, patches re-ported or dropped |
| Root `overrides` | Exact pins move with what holds them; floors rise, and go once no parent needs them |
| Each held pin in `DEPENDENCIES.md` | Check its "Unblocked by"; move it when that holds, update the line when it does not |
| Transitive dependencies | Re-resolve `bun.lock` within the existing ranges |
| `tools/bun-lint` canaries | All together, to a canary at least seven days old |
| `@openwaggle/web-access` | Newest commit on the fork's `openwaggle` branch. Never merge upstream into the fork |
| Bun and Node | `packageManager`, `.bun-version`, `.node-version` |
| GitHub Actions | Full commit SHA plus its `# vN` comment, released at least seven days ago |
| Electron and native modules | Plus `build:unpack` and `packaged-app:smoke` |

The gates still hold:

- **Release age.** `bun outdated` lists the newest release whatever its age, so check each
  target's publish date (`bun pm view <name> time`). A release younger than seven days stays held,
  with its `DEPENDENCIES.md` line dated, and next week takes it. Pi is already exempt. Add a
  `minimumReleaseAgeExcludes` entry only in the two cases the docs name, as an exact
  `name@version` with its reason and removal date in a comment: a security fix
  (`docs/dependency-updates.md`), and a dependency a new Pi release repins to a version younger
  than seven days (`docs/pi-runtime-upgrades.md` step 3).
- **Tests.** `AGENTS.md` and ADR 0099 decide which tests run locally, over every doc this skill
  follows, `docs/pi-runtime-upgrades.md` step 7 included: the pre-push hook runs the affected
  unit tests (all of them when `bun.lock` or `patches/` changes), and CI runs every tier.
- **RC freeze.** List the app releases: `gh release list --exclude-drafts --limit 1000`, keeping
  only tags that match `^v\d+\.\d+\.\d+`, since package releases (`pi-waggle-v…`) share the list.
  When the newest is a `-rc.N`, app code is frozen
  (`docs/release-and-versioning.md#rc-freeze-and-promotion-guard`). Every package move changes
  `bun.lock`, and the toolchain and Actions moves change `.bun-version`, `.node-version` or
  `.github/`, none of which the promotion guard ignores, so move nothing: report "RC freeze" and end.

## Major impact: split it out and grill

A package or group has a major impact when any of these holds:

1. Users would notice: UI, a default, a supported platform, a provider, model or sign-in flow.
2. It changes a contract: IPC, preload, the Pi package API, a `packages/*` public export, the
   settings format, a database schema or migration, persisted session data.
3. The adaptation is over about 150 changed lines outside tests, or over about 10 files. A
   mechanical rename or a codemod does not count.
4. Electron, React, Effect, TypeScript, Bun, Node or Vite moves a major version, or a Pi release's
   patches do not re-port cleanly.
5. A patch can neither be dropped nor re-ported as it is, or two valid adaptations exist and no
   ADR or doc settles which.
6. It needs a test or check skipped, weakened or deleted (`bun run check:no-cheating`).

Leave such a package at its version in the batch PR, and keep going with the rest. After the
merge, or right away when nothing else moved, run `grill-with-docs` on each one in this Session:
what changes, the options, and your recommendation. Its first question ends the Run. The final
message lists the packages on one line, `deps-grill: name@from->to, …`, and the Session stays
unarchived while it waits. Once the maintainer settles them, the work goes through this same flow
as its own PR.

## Workflow

1. **Start.** `git fetch origin`, then `git ls-remote --exit-code --heads origin
   ow/deps-YYYY-MM-DD`. Any exit but 0 or 2 is a failure: stop and report it. Exit 0, or a PR
   from that branch in `gh pr list --head ow/deps-YYYY-MM-DD --state all`, means a run already
   happened today: go to step 13. A local branch of that name without a PR is an earlier run that
   stopped before its push: stop and report it. Otherwise
   `git switch -c ow/deps-YYYY-MM-DD origin/main`, and run
   `bun install --frozen-lockfile` when `node_modules` is missing.
2. **Skip what is already open.** `gh pr list --state open --search "head:ow/deps-"` lists earlier
   batches. Earlier grills are the unarchived Sessions of this schedule, which titles each Session
   with its name, "Weekly dependency bump", and the date: `hive` `list` (it leaves archived
   Sessions out), other than this one, then read the last message of each with `hive` `turns` for its
   `deps-grill:` line. Leave out each package an open PR moves or an open grill names, and say so
   in the PR body. An earlier batch PR belongs to the Session that opened it: when that Session
   is unarchived and not waiting for the maintainer, and this Session holds `sessions:message`,
   send it a `hive` `follow_up` to finish its PR. Otherwise list the PR in the final report for
   the maintainer. Never merge it from here.
3. **Survey.** `bun outdated --recursive`, `DEPENDENCIES.md`, each `patches/*.patch`, the root
   `overrides`, the files in Scope. Write the plan as a table (package, from, to, kind of move,
   group, held-or-moves) to the scratch directory.
4. **Read the changes.** For every package that moves a minor or more, or is before 1.0, read the
   changelog or release notes from the pinned version to the target. Note each breaking change and
   each fix that touches a patch or a held pin. Use `web_search` and `fetch_content` (load them
   with `tool_search`) when the repository has no changelog.
5. **Patches.** For each `patchedDependencies` entry whose package moves: when the release fixes
   what the patch does, delete the patch, its registration and its `DEPENDENCIES.md` line, and
   name in the commit the test that line points at, which the hook or CI then runs. When it does
   not, re-port the patch to the new version (Pi: `docs/pi-runtime-upgrades.md` step 5). When the
   upstream issue is still open and the package does not move, leave it.
6. **Bump by group.** One commit per related group (`@effect/*`, `@tanstack/*`, `@xterm/*`, Pi,
   Sentry, Astro, the Bun canaries, Actions, toolchain, and so on). For each group: edit the
   versions, `bun install`, adapt the code to each breaking change, update `DEPENDENCIES.md` and any
   doc, memory topic, ADR or skill the move makes wrong, then `bun run check:changed` and
   `bun run typecheck`. When a group grows a size budget, follow
   [Performance budgets](#performance-budgets) before the next group, not only
   `perf:budgets:update`. Run test tiers only as `AGENTS.md` allows: the one test file you are
   writing, or one a hook or CI reported failing. Check each group against
   [Major impact](#major-impact-split-it-out-and-grill) as you go, and drop a group that trips it
   back to its old versions.
7. **Native and Electron.** When `electron`, `node-pty`, `better-sqlite3` or `sharp` moved, run
   `bun run prepare:native:node`, `bun run prepare:native:electron`, `bun run build:unpack` and
   `bun run packaged-app:smoke`.
8. **Renderer QA.** When a group the renderer loads moved (React, TanStack, Lexical, xterm, Tailwind,
   lucide), spawn a `qa` Worker on a hidden app (hive-orchestration skill). Never run headed QA.
9. **Verify.** `bun install --frozen-lockfile` and `bun run check`. A failing `perf-budgets` step
   goes through [Performance budgets](#performance-budgets). The pre-push hook runs the unit tests
   the change affects, and CI runs every tier.
10. **Nothing moved.** When the plan is empty, or every move is held or split out, open no PR. Go
   to step 13.
11. **PR.** Run the `pr` skill. Title `chore(deps): weekly dependency updates YYYY-MM-DD`, or
   `fix(deps): …` when `packages/**` changes (`docs/agents/release.md`). The body lists every move
   with its breaking changes and adaptations, every dropped or re-ported patch, what stays held and
   why, and what was split out to grill.
12. **Ready and merge.** Run the `ready` skill; its step 9 runs `babysit`. When `babysit`
   converges, go to [Merge](#merge). A step in those skills that asks the maintainer is a grill:
   stop there.
13. **End.** Report the PR and merge commit, or "nothing to bump", "RC freeze" or "already run
   today", with what stays held. When nothing waits for the maintainer, archive this Session with `hive` `archive` as the
   last action. A Session a person started by hand stays as it is.

## Performance budgets

`performance/perf-budgets.json` holds size budgets: package files and bytes, boot and startup
bundle bytes, lazy modules. When a bump raises one above main's value:

1. Find which package grew which metric (`.agents/memory/performance.md` says how to attribute
   renderer bytes). Run `bun run perf:budgets:update` so `check` passes on the measured values.
2. Bring it back down with fixes that keep behaviour: a narrower import or subpath entry, lazy
   loading of a module startup does not need, tree-shaking fixes in our config or barrels, one copy
   of a duplicated package through an override every consumer accepts, dropping a dependency the
   bump made redundant.
3. Never add a patch to save bytes, pin a package back, remove or change a feature, or change a
   metric's definition, its quantum or what it measures. `perf:budgets:update` only records the
   measurement. A fix that trips [Major impact](#major-impact-split-it-out-and-grill)
   is grilled.
4. When no allowed fix gets under main's value without a regression, add a `## Performance budget`
   section to the PR body: each metric over budget, by how much, what you tried, why each attempt
   failed. Then wait until the gate's run for the PR's head SHA has `conclusion: failure`, add the
   label, and re-run that run's failed jobs. `pr:watch --rerun-job` refuses the gate, because it
   is not a required check:

   ```bash
   gh run list --workflow perf-gate.yml --branch <branch> --limit 5 \
     --json databaseId,headSha,status,conclusion
   gh pr edit <n> --add-label perf-budget-increase
   gh run rerun <run id for the head SHA> --failed
   ```

   The gate counts a label only when it was added after the run's first attempt began. After each
   new push, remove it (`gh pr edit <n> --remove-label perf-budget-increase`) and add it again.

Timings in the gate report never block. Copy a large timing regression into the PR body.

## Merge

Merge only when all of these hold on the same head SHA:

- `babysit` reports `converged`;
- every check on that head passed, the advisory Performance Gate included (green, or green through
  the label above);
- no review thread is open. Resolve a thread only after a fix or evidence closed it, or after a
  bot's polish finding got the one-line reply `babysit` gives it. A thread that needs the
  maintainer, or one from a person, stays open, and that is a grill;
- no person has asked to hold or change it: `gh pr view <n> --json reviewDecision,reviews,comments`
  shows no `CHANGES_REQUESTED`, and no comment or review from a person (not a bot) that a fix has
  not answered. A `CHANGES_REQUESTED` clears only when that person approves or dismisses it, so
  after the fix stop and ask the maintainer in chat: it is a grill, as is a request to hold or
  decide.

`babysit` does not resolve threads, so list the open ones (`isResolved: false`) and resolve each
that is closed. While `hasNextPage` is true, run the query again with `-f after=<endCursor>`:

```bash
gh api graphql -F n=<n> -f query='query($n: Int!, $after: String) {
  repository(owner: "OpenWaggle", name: "OpenWaggle") { pullRequest(number: $n) {
  reviewThreads(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
  nodes { id isResolved path line } } } } }'
gh api graphql -f id=<thread id> -f query='mutation($id: ID!) {
  resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }'
```

Then:

```bash
gh pr merge <n> --squash --match-head-commit <sha>
```

Never `--auto`: it would merge on the required checks alone. The ruleset does not require an
up-to-date branch, so replay onto `main` only when `gh pr view <n> --json mergeable` says
`CONFLICTING`, or when `main` changed `bun.lock` or a manifest since the branch point. Replay with
the lease push (git-guardrails skill), re-resolve `bun.lock` and version lines with `bun install`,
run a short review of `git range-diff origin/main <old-head> HEAD`, and run `babysit` again. Any
other conflict is a grill.
