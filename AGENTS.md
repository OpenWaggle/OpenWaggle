# AGENTS.md

This is the root entrypoint for agentic coding work in OpenWaggle. Keep this file short; load deeper guidance only when the task needs it.

## Start Here

1. Inspect the current working tree before editing: `git status --short --branch`.
2. Treat uncommitted work as source of truth. Another agent may be refactoring this repository; do not overwrite, revert, unstage, or "clean up" work you did not create.
3. For non-trivial work, read the `MEMORY.md` index before planning, then load only the `.agents/memory/<topic>.md` files whose trigger matches the area you touch (Pi, Session Host, renderer, release, tooling, and so on). Do not load every topic.
4. Load `.agents/standards.md` before architectural, TypeScript, renderer, Pi, Electron, testing, or tooling changes.
5. Load `.agents/verification.md` before deciding which checks to run.
6. Load skills from `.agents/skills/<skill-id>/SKILL.md` only when the task or user explicitly calls for that expertise.
7. For pattern matching, exhaustive union handling, runtime guards, or boundary assertions, prefer `@openwaggle/ts-match` when it improves clarity or type safety. Load `.agents/skills/ts-match/SKILL.md` before implementing those patterns.

## Commands

Use `bun` only: `bun install`, `bun run <script>`, `bun run --filter <package> <script>`, and `bunx <bin>`. Repository scripts run with `bun scripts/<name>.ts`, and every Vitest tier runs on the Bun runtime (`bun --bun vitest`). Node.js still runs Electron tooling, native module builds and the MCP conformance client, so keep Node 26.15.1 installed (`.node-version`); Node 24.23 or later on the 24 line also works.

```bash
bun install              # Install from bun.lock (Bun version: packageManager / .bun-version)
bun run dev              # Electron dev app
bun run dev:debug        # Hidden Electron dev app with CDP on the first free port of 9223-9225
bun run dev:debug:stop   # Stop a hidden app: <port>, or --all for this checkout's
bun run build            # Production build
bun run typecheck        # One bun check -b over node, web and renderer tests
bun run lint             # oxfmt check + type-aware `bun lint` (oxlint.config.mts) + repository standards
bun run lint:fix         # Format with oxfmt and apply lint fixes
bun run lint:oxlint      # Same lint config through oxlint, the fallback runner
bun run format           # Format with oxfmt (.oxfmtrc.json)
bun run check:changed    # Format, lint and standards on files changed vs origin/main: run after each edit
bun run check:no-cheating # Fails a change since origin/main that checks less (suppressions, tsconfig, budgets, skipped tests)
bun run check            # Full static verification
bun run verify           # Pre-push verification: commit policy, typecheck, lint, the unit tests the branch affects
bun run test             # Unit + integration + component tests
bun run test:unit        # Unit tests
bun run test:integration # Integration tests
bun run test:component   # Component tests
bun run test:coverage    # Coverage report
```

A new OpenWaggle worktree runs `bun install --frozen-lockfile` before the agent's first turn, from the shared Workspace setup in the main checkout's `.openwaggle/actions.json` (each person turns it on once in Settings > Project actions). If `node_modules` is missing, run it yourself.

`check`, `verify`, `lint`, `typecheck` and `check:changed` run `scripts/check/run.ts` (steps in `scripts/check/steps.ts`): parallel steps, one line when green, `file:line:col` findings plus a `fix:` hint when not, full logs in `.tmp/check/<step>.log`. `bun scripts/check/run.ts --list` shows the steps; `--only <ids>` runs some.

## CI Gates

CI runs on pull requests and, after ADR 0033, without a merge queue: once the required per-PR checks pass (Commit Policy, Typecheck & Lint, Unit Tests, Integration & Component Tests, Integration Tests (2/2), Node Integration Tests (1/2), Node Integration Tests (2/2), MCP Conformance, Package Release Gate, `license/cla`), a PR merges directly, without having to hold `main`'s latest commit. `bun run package-release:bootstrap` reports a live ruleset that requires other checks or still requires up-to-date branches. The Performance Gate (`.github/workflows/perf-gate.yml`) also runs per PR but is advisory, not part of the merge ruleset: a red check means a budget went over main's, for the maintainer to read, and its timings are reported only. There is no Electron E2E suite — it was removed and per-PR gating relies on unit + integration + MCP conformance (mirroring `pingdotgg/t3code`); a non-gating nightly cross-OS packaged canary (`.github/workflows/nightly.yml`) builds and smokes the app on macOS/Linux/Windows. The npm-package supply-chain provenance attestation (`package-release.yml` + the fail-closed guards enforced by `bun run check`) and the human-approved app-release flow in `release.yml` are unchanged. Git hooks: `pre-commit` formats staged files with oxfmt, `commit-msg` checks the Conventional Commit subject, and `pre-push` refuses a push that drops commits from any branch outside `ow/`, then runs `bun run verify`: the static checks and only the unit tests the files changed since the merge base with `origin/main` need, those that import a changed TypeScript file or name a changed file by its path (`prepush:main`, every tier, for a push to `main`; ADR 0099). CI runs every tier on the pushed commit. An agent does not run test tiers or `verify` on top of the hook. Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing. Never skip the hooks; `.pi/extensions/git-guardrails.ts` blocks that and every force push but the `ow/*` lease push below.

## Repository Model

OpenWaggle is an Electron desktop coding-agent UI on top of Pi.

- Main process: `src/main/`, Node/Electron, Effect services, ports, adapters, IPC, persistence.
- Preload: `src/preload/`, typed bridge from renderer to IPC.
- Renderer: `src/renderer/src/`, React 19, React Compiler, TanStack Router/Query, Zustand, Tailwind v4.
- Shared: `src/shared/`, platform-neutral types, schemas, constants, and pure utilities.
- OpenWaggle app Pi SDK imports belong under `src/main/adapters/pi/`; dedicated Pi packages may import Pi SDKs inside `packages/pi-*`.
- Provider/model/auth metadata comes from Pi through OpenWaggle ports, not a parallel OpenWaggle registry.

## Operating Rules

- Do not use the global `herdr-orchestration` skill in this repository. OpenWaggle Hive QA must
  create and coordinate Workers through the native `hive` tool and Session Host so tests exercise
  the product path rather than an external orchestrator.
- For Hive work, use the native `hive` tool to spawn durable Worker Sessions, then wait, read,
  and review their results. A Worker has its own transcript and may use the same checkout or a
  separate worktree. Before you spawn one, load `.agents/skills/hive-orchestration/SKILL.md`: it
  says which Agent definition fits (`explorer`, `implementer`, `reviewer`, `qa`), which Workspace
  to choose and how the work comes back. Use `report` for peer context, `follow_up` for a later
  Run, and `steer` only for the exact active Run. See the
  [Hive guide](website/src/content/docs/using-openwaggle/hives-and-sessions.md) and
  [agent domain map](docs/agents/domain.md).
- Whenever a product, architecture, release, or process decision is needed, run the `grill-with-docs` skill (`.agents/skills/grill-with-docs/SKILL.md`) instead of deciding unilaterally or asking an ad-hoc list of questions.
- Do not commit, push, reset, clean, checkout, restore, or delete branches unless the maintainer explicitly approves that exact action. Exceptions: an `implementer` Worker in its own worktree commits locally on that worktree's branch, and never pushes; the Session running the `dependency-bump` skill creates, commits, pushes and replays onto main its own `ow/deps-YYYY-MM-DD` branch.
- PR workflow: `/pr` opens a draft, `/ready` gets an independent review and marks it ready, and `/babysit` runs as soon as a PR leaves draft (`.agents/skills/{pr,ready,babysit}`). Invoking one approves the commits and pushes it makes on the current branch; never merge (except the Session running the `dependency-bump` skill, for its own `ow/deps-YYYY-MM-DD` PR), and never force push, except a lease push that replays your own `ow/*` PR branch onto main (see the git-guardrails skill).
- Do not use destructive commands to resolve local conflicts. Ask if unrelated work blocks the task.
- Prefer additive or isolated changes when another agent is active.
- Add, remove or upgrade a dependency only with the maintainer's approval (the Session running the `dependency-bump` skill has it, for its own PR); a held pin gets its line in `DEPENDENCIES.md`.
- A change that makes an ADR, doc, memory topic or skill wrong updates it in the same change.
- After changing source, write or update the tests that cover it and run `bun run check:changed` and `bun run typecheck`. Do not run test tiers or `verify` yourself: the pre-push hook runs the affected unit tests and CI runs every tier. Agents may run alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI reported failing.
- Legacy vendor-specific agent configuration has been removed; keep this repository centered on `AGENTS.md` and `.agents/`.
- Legacy agent memory files were removed; durable project memory lives in `.agents/memory/<topic>.md`, indexed by `MEMORY.md`.
- `docs/agents/` holds the agent-facing guides listed under Agent skills below (issue tracker, triage labels, domain, design, release). Change them only when the work changes what they describe.
- Before adding or editing anything under `website/src/content/docs/` (pages, screenshots, alt text, tables), load `.agents/skills/write-docs/SKILL.md`. User docs follow the guide, reference and overview split in ADR 0061.
- Project-local skills are discovered from `.openwaggle/skills` and `.agents/skills`; same-name `.openwaggle` skills win at runtime.

## Standards And Verification

- Engineering standards: `.agents/standards.md`. Each rule is a public lint rule or cites its OpenWaggle source.
- Held and behind-latest dependency pins: `DEPENDENCIES.md`.
- Validation matrix: `.agents/verification.md`.
- Durable project memory: `MEMORY.md` (index) and `.agents/memory/` (topic files).
- Architecture index: `docs/architecture.md`.
- Architecture docs: `docs/first-principles.md`, `docs/system-architecture.md`, `docs/hexagonal-architecture.md`, `docs/renderer-architecture.md`.
- Architecture decisions: `docs/adr/`.
- User-facing docs source: `website/src/content/docs/`.

## Agent skills

### Issue tracker

OpenWaggle uses GitHub Issues and the GitHub roadmap project for issue planning. See `docs/agents/issue-tracker.md`.

### Triage labels

Use Matt-style triage roles as canonical GitHub labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

OpenWaggle is a single product domain with a sectioned domain map for Pi runtime, session projection, renderer, providers, MCP, and release work. See `docs/agents/domain.md`.

### Design docs

Agent-facing product and UI guidance lives in `docs/agents/design.md`; canonical user-facing docs remain under `website/src/content/docs/`.

### Release docs

Agent-facing release and update-track guidance lives in `docs/agents/release.md`; the canonical release reference is `docs/release-and-versioning.md`.

## Definition Of Done

1. Scope is met without unapproved side effects.
2. Types, lint and architecture are green (`check:changed`, `typecheck`) or reported with exact blockers. Tests run in the pre-push hook and in CI, not separately: a change committed but not pushed reports "tests run on push and in CI".
3. Fallow (`bun run check:fallow`) and React Doctor (`bun run check:react-doctor`) report zero findings; both are required steps of `check` and CI. Fix findings in code; a false positive gets a `.fallowrc.jsonc` or `doctor.config.ts` entry with its reason, never a suppression comment.
4. Visible renderer UI changes (`src/renderer/src/features/**/components/**` and `src/renderer/src/shared/ui/**`, excluding tests) require hidden Electron QA via `bun run dev:debug` (`electron-qa` skill) and inspection of captured screenshots before `bun run pr:ready` (`## Electron QA` in `--review-file`, or `N/A: <reason>` for non-visual refactors). Preload, IPC, and interaction changes also run hidden Electron QA via `bun run dev:debug` when practical. Every completed agent-run Electron QA captures representative screenshots outside the repository and renders them in the final report. Never run headed Electron QA without the maintainer's explicit approval for that exact run.
5. Significant OpenWaggle technical findings are added to the matching `.agents/memory/<topic>.md` file (a new topic gets one line in the `MEMORY.md` index) or a focused skill, not to deleted legacy memory files.
6. The final report states what changed, what was validated, and any remaining risk.
