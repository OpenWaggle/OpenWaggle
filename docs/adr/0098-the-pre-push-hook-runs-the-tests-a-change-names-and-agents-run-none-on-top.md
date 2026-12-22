---
status: accepted
---

# The pre-push hook runs the tests a change names, and agents run none on top

Date: 2026-12-22

Since December 2026 the pre-push hook's `bun run verify` has run only the unit tests affected by the files changed since the merge base with `origin/main` (`scripts/check/affected-unit-tests.ts`). TypeScript under `src/` and `packages/` reaches its tests through Vitest's module graph. Every other file did not, so a change to any of them added every unit test under `scripts/`, on the grounds that those tests read workflows, docs and scripts from disk.

That rule fired on almost every push. A push of three files (`scripts/install.sh`, its test and one memory topic) ran 338 test files and 3,701 tests in 12 minutes. Agents also ran test files, tiers and `verify` themselves before handing off or pushing, so the same tests ran two or three times on a machine several Sessions share, and CI ran them all again on the pushed commit.

## Decision

- **The hook runs only the tests a change needs (Q55 = A).** For a changed file the module graph cannot follow, which is anything not TypeScript under `src/` or `packages/`, deletions included, the hook adds the unit test files whose source text holds that file's full repository path (`scripts/install.sh`, `.github/workflows/ci.yml`). The result is unioned with the module graph's selection for the TypeScript changes. The three-file push above now runs 13 test files.
- **The full path, not the basename.** Measured over the repository's 2,122 such files and 3,250 unit test files, the basename selected 1.47 test files per changed file against 0.24 for the full path. Every `package.json` selected 91 tests and every `README.md` 39, nearly all of which never read it.
- **The whole-tier fallbacks stay.** No merge base, a change to `bun.lock`, `bunfig.toml` or `patches/`, and Vitest's own rule for a `package.json`, the tier config, a file it imports or a setup file each still run the whole unit tier.
- **CI runs the rest.** A test that finds its files by a glob or a directory (every `SKILL.md`, every ADR), or builds a path from parts, is no longer run before a push. CI runs every tier on the pushed commit and catches it there, and a push to `main` still runs every tier (`prepush:main`).
- **Agents run no tests on top of the hook.** An agent runs `bun run check:changed` and `bun run typecheck`, both static. It does not run test files, test tiers or `verify`: the hook runs the affected unit tests on push and CI runs every tier. The one exception is optional, a `tdd` red/green run of the single test file being written, with `--maxWorkers=1`. Work committed but not pushed, such as an implementer Worker's, reports "tests run on push and in CI".
- **The selection can be inspected.** `bun --bun scripts/check/affected-unit-tests.ts --list [<file>...]` prints the test files the hook would run, for the branch's changes or for the files given.

## Considered Options

- **Keep every `scripts/` unit test for any non-TypeScript change.** Rejected. It ran hundreds of files for a doc edit, and it was the cause of the 12-minute push.
- **Match the basename as well as the full path.** Rejected on the numbers above. It would also catch a test that builds `path.join('scripts', 'install.sh')`, but it selects six times as many tests, most of them for `package.json` and `README.md` changes that Vitest or nobody reads.
- **Let agents keep running the covering tests before a handoff.** Rejected. Those runs repeated the hook's work and CI's on a shared machine, and a green local run of a few files proved less than the CI run that followed anyway.
- **Run no tests before a push.** Rejected. The hook's few seconds of affected tests still stop most broken pushes before CI spends a run on them.

## Consequences

- A push can go out with a failing test that finds its files by a glob, reads TypeScript as text, or loads a module through a computed specifier. CI fails the pull request and the author fixes it there.
- The docs-style test of the website finds pages by directory, so a docs page that breaks a style rule is reported by CI's Website & Docs Rehearsal, not by the hook.
- `AGENTS.md`, `.agents/verification.md`, the `implementer`, `reviewer` and `qa` definitions, and the `tdd`, `diagnose`, `babysit`, `hive-orchestration`, `pi-integration` and `write-docs` skills say who runs which tests.
