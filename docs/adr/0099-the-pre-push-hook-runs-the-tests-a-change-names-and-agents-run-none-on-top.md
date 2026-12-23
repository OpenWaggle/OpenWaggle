---
status: accepted
---

# The pre-push hook runs the tests a change names, and agents run none on top

Date: 2026-12-22

Since December 2026 the pre-push hook's `bun run verify` has run only the unit tests affected by the files changed since the merge base with `origin/main` (`scripts/check/affected-unit-tests.ts`). TypeScript under `src/` and `packages/` reaches its tests through Vitest's module graph. Every other file did not, so a change to any of them added every unit test under `scripts/`, on the grounds that those tests read workflows, docs and scripts from disk.

That rule fired on almost every push. A push of three files (`scripts/install.sh`, its test and one memory topic) ran 338 test files and 3,701 tests in 12 minutes, at a load average that reached 365 while other worktrees ran their own tests (22 December 2026). On an idle machine the rule's own measurement put those `scripts/` tests at about 13 s. Agents also ran test files, tiers and `verify` themselves before handing off or pushing, so the same tests ran two or three times on a machine several Sessions share, and CI ran them all again on the pushed commit.

The maintainer chose this in the grilling that planned issue #622 (question 55, answer A, in the Queen Session `499dd478`).

## Decision

- **The hook runs only the tests a change names.** Every changed file, deletions included, goes to Vitest's module graph as before, which finds the tests that import changed TypeScript. The hook also adds the unit test files that name a changed file. A test names one when its source text holds the file's full repository path (`scripts/install.sh`, `.github/workflows/ci.yml`, `src/renderer/index.html`), not followed by more of a path (`scripts/install.sh.bak` and `README.mdx` do not count), or holds one of the file's ancestor directories of two segments or more as a whole quoted string literal (`'.github/workflows'`, `'website/public/screenshots'`). The naming rule applies to TypeScript under `src/` and `packages/` too, since a test can read one as text. A path of two segments or more counts wherever it appears, after `./`, `../../`, `${ROOT}/` or inside a URL, so `tools/scripts/release.sh` also names `scripts/release.sh`. A root file such as `README.md` must also start a path: `./README.md`, `../../README.md`, `${root}/README.md` and `ROOT + '/README.md'` name it, `fixtures/x/README.md` does not. The test sources are read once per run. The push of `scripts/install.sh`, `scripts/__tests__/quick-installer-download-retry.unit.test.ts` and `.agents/memory/release-and-ci.md` now runs 13 test files.
- **Tests name what they read.** A test that reads a repository file or directory names it by its full repository path as a literal, never in pieces or relative to the test file (`.agents/standards.md`, Testing). The workflow, schema, screenshot, docs page and `src/renderer/index.html` tests were rewritten this way with this decision.
- **The full path, not the basename, and no one-segment directory.** Measured over the repository's 2,122 files outside the graph and 3,250 unit test files, the basename selected 1.47 test files per changed file. Every `package.json` selected 91 tests and every `README.md` 39, nearly all of which never read it. Measured again over the 1,651 tracked files at `48a7e6927` left after removing TypeScript under `src/` and `packages/`, files whose name marks a test (`*.test.ts`, `*.test.tsx`, `*.spec.*`), and `bun.lock`, `bunfig.toml` and `patches/` (which run the whole tier), the full path alone selects 0.31 test files per changed file, and 1.24 with the directory literals. A one-segment directory such as `'scripts'` or `'docs'` would do the same.
- **The whole-tier fallbacks stay.** No merge base, a change to `bun.lock`, `bunfig.toml` or `patches/`, and Vitest's own rule for a `package.json`, the tier config, a file it imports or a setup file each still run the whole unit tier.
- **CI runs the rest.** A test that finds its files by a glob, by a one-segment directory or by a path built from parts is not run before a push. CI runs every tier on the pushed commit and catches it there, and a push to `main` still runs every tier (`prepush:main`).
- **Agents run no tests on top of the hook.** An agent runs `bun run check:changed` and `bun run typecheck`, both static. It does not run test tiers or `verify`: the hook runs the affected unit tests on push and CI runs every tier. Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing. Work committed but not pushed, such as an implementer Worker's, reports "tests run on push and in CI".
- **The selection can be inspected.** `bun --bun scripts/check/affected-unit-tests.ts --list [<file>...]` prints the test files the hook would run, for the branch's changes or for the files given.

## Considered Options

- **Keep every `scripts/` unit test for any non-TypeScript change.** Rejected. It ran hundreds of files for a doc edit, and it was the cause of the 12-minute push.
- **Match the basename as well as the full path.** Rejected on the numbers above. It would also catch a test that builds `path.join('scripts', 'install.sh')`, but it selects six times as many tests, most of them for `package.json` and `README.md` changes that Vitest or nobody reads. Writing the test with the full path is cheaper.
- **Let agents keep running the covering tests before a handoff.** Rejected. Those runs repeated the hook's work and CI's on a shared machine, and a green local run of a few files proved less than the CI run that followed anyway.
- **Run no tests before a push.** Rejected. The hook's few seconds of affected tests still stop most broken pushes before CI spends a run on them.

## Consequences

- A push can go out with a failing test that finds its files by a glob or builds their path, or loads a module through a computed specifier. CI fails the pull request and the author fixes it there.
- An integration or component test an agent writes runs first in CI, unless the agent runs that one file while writing it: the hook runs unit tests only.
- A replay of an `ow/*` branch onto `main` that resolves conflicts runs only the tests the branch's own changes select, not those the merged-in files would. CI runs every tier on the replayed head.
- `AGENTS.md`, `.agents/verification.md`, `.agents/standards.md`, the `implementer`, `reviewer` and `qa` definitions, and the `tdd`, `diagnose`, `babysit`, `hive-orchestration`, `pi-integration`, `write-docs` and `code-review` skills say who runs which tests.
