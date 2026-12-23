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

The maintainer approved this flow on 2026-12-24. Running this skill approves:

- committing and pushing on its own `ow/deps-YYYY-MM-DD` branch, and lease-pushing a replay of
  that branch onto `main` (git-guardrails skill);
- resolving a review thread on that PR that a fix or evidence closed;
- adding the `perf-budget-increase` label under [Performance budgets](#performance-budgets);
- squash-merging that PR under [Merge](#merge).

These override the "never merge" and "never resolve a review thread" rules of `AGENTS.md`, `ready`
and `babysit` for that PR only. Everything else in those skills applies. Never use `--admin`, a
ruleset bypass, `--no-verify` or a force push other than the lease push.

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

- **Release age.** Never add a `minimumReleaseAgeExcludes` entry, except for a security fix that
  `docs/dependency-updates.md` allows. A release younger than seven days stays held, with its
  `DEPENDENCIES.md` line dated, and next week takes it. Pi is already exempt.
- **RC freeze.** When the newest published GitHub release is a `vX.Y.Z-rc.N`
  (`gh release list --exclude-drafts --limit 10`), app code is frozen
  (`docs/release-and-versioning.md#rc-freeze-and-promotion-guard`). Move only what the promotion
  guard ignores, such as `website/` outside the bundled docs. When nothing is left, report "RC
  freeze" and end.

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
what changes, the options, and your recommendation. Its first question ends the Run. Put one line
in that final message so a later week finds it: `deps-grill: name@from->to, …`. Once the
maintainer settles them, the work goes through this same flow as its own PR.

## Workflow

1. **Start.** `git fetch origin`, then branch `ow/deps-YYYY-MM-DD` from `origin/main`. Run
   `bun install --frozen-lockfile` when `node_modules` is missing.
2. **Skip what is already open.** `gh pr list --state open --search "head:ow/deps-"` lists earlier
   batches. Find earlier grills: `hive` `search` for `deps-grill:` among unarchived Sessions. Leave
   out each package an open PR moves or an open grill names, and say so in the PR body. If an
   earlier batch PR is open and is not waiting for the maintainer, finish it first with this
   workflow from [Merge](#merge).
3. **Survey.** `bun outdated --recursive`, `DEPENDENCIES.md`, each `patches/*.patch`, the root
   `overrides`, the files in Scope. Write the plan as a table (package, from, to, kind of move,
   group, held-or-moves) to the scratch directory.
4. **Read the changes.** For every package that moves a minor or more, or is before 1.0, read the
   changelog or release notes from the pinned version to the target. Note each breaking change and
   each fix that touches a patch or a held pin. Use `web_search` and `fetch_content` (load them
   with `tool_search`) when the repository has no changelog.
5. **Patches.** For each `patchedDependencies` entry whose package moves: when the release fixes
   what the patch does, delete the patch, its registration and its `DEPENDENCIES.md` line, and run
   the test that line names without the patch. When it does not, re-port the patch to the new
   version (Pi: `docs/pi-runtime-upgrades.md` step 5). When the upstream issue is still open and
   the package does not move, leave it.
6. **Bump by group.** One commit per related group (`@effect/*`, `@tanstack/*`, `@xterm/*`, Pi,
   Sentry, Astro, the Bun canaries, Actions, toolchain, and so on). For each group: edit the
   versions, `bun install`, adapt the code to each breaking change, update `DEPENDENCIES.md` and any
   doc, memory topic, ADR or skill the move makes wrong, then `bun run check:changed` and the tests
   that cover the touched code. Check each group against [Major impact](#major-impact-split-it-out-and-grill)
   as you go, and drop a group that trips it back to its old versions.
7. **Native and Electron.** When `electron`, `node-pty`, `better-sqlite3` or `sharp` moved, run
   `bun run prepare:native:node`, `bun run prepare:native:electron`, `bun run build:unpack` and
   `bun run packaged-app:smoke`.
8. **Renderer QA.** When a group the renderer loads moved (React, TanStack, Lexical, xterm, Tailwind,
   lucide), spawn a `qa` Worker on a hidden app (hive-orchestration skill). Never run headed QA.
9. **Verify.** `bun install --frozen-lockfile`, `bun run check`, `bun run test`.
10. **Nothing moved.** When the plan is empty, or every move is held or split out, open no PR. Go
   to step 13.
11. **PR.** Run the `pr` skill. Title `chore(deps): weekly dependency updates YYYY-MM-DD`, or
   `fix(deps): …` when `packages/**` changes (`docs/agents/release.md`). The body lists every move
   with its breaking changes and adaptations, every dropped or re-ported patch, what stays held and
   why, and what was split out to grill.
12. **Ready, babysit, merge.** Run the `ready` skill, then `babysit` from its step 9, then
   [Merge](#merge). A step in those skills that asks the maintainer is a grill: stop there.
13. **End.** Report the PR and merge commit, or "nothing to bump", or "RC freeze", with what stays
   held. When this Session was started by the schedule and nothing waits for the maintainer,
   archive it with `hive` `archive` as the last action.

## Performance budgets

`performance/perf-budgets.json` holds size budgets: package files and bytes, boot and startup
bundle bytes, lazy modules. When a bump raises one above main's value:

1. Find which package grew which metric. Run `bun run perf:budgets:update` so `check` passes on
   the measured values.
2. Bring it back down with fixes that keep behaviour: a narrower import or subpath entry, lazy
   loading of a module startup does not need, tree-shaking fixes in our config or barrels, one copy
   of a duplicated package through an override every consumer accepts, dropping a dependency the
   bump made redundant.
3. Never add a patch to save bytes, pin a package back, remove or change a feature, or change a
   budget, a metric or what it measures. A fix that trips [Major impact](#major-impact-split-it-out-and-grill)
   is grilled.
4. When no allowed fix gets under main's value without a regression, add a `## Performance budget`
   section to the PR body: each metric over budget, by how much, what you tried, why each attempt
   failed. Then add the `perf-budget-increase` label and re-run the Performance Gate job. A label
   counts only for the push it was added after, so label again after each push.

Timings in the gate report never block. Copy a large timing regression into the PR body.

## Merge

Merge only when all of these hold on the same head SHA:

- `babysit` reports `converged`;
- every check on that head passed, the advisory Performance Gate included (green, or green through
  the label above);
- no review thread is open. Resolve a thread only after a fix or evidence closed it. A thread that
  needs the maintainer stays open, and that is a grill.

Then:

```bash
gh pr merge <n> --squash --match-head-commit <sha>
```

Never `--auto`: it would merge on the required checks alone. When `main` moved, replay the branch
onto `origin/main`, lease-push it (git-guardrails skill), run a short review of
`git range-diff origin/main <old-head> HEAD`, and run `babysit` again. A conflict only in
`bun.lock` or in version lines is re-resolved with `bun install`. Any other conflict is a grill.
