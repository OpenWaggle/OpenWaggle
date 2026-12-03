---
name: ready
description: Take a draft GitHub PR to ready for review. Use on /ready or when asked to mark a PR ready. Runs fresh-context review rounds in Hive Worker Sessions until the review converges, then bun run pr:ready gates, publishes the blast radius and review evidence, marks the PR ready, and hands off to babysit.
---

# Ready

Move a draft PR to ready for review once an independent reviewer has reviewed its exact head.

## Rules

- The reviewer is a fresh Hive Worker Session created from the `standards-reviewer` Agent definition (`.agents/agents/standards-reviewer.md`), with no memory of writing the code. It reviews against `.agents/standards.md`, reports only, and has no edit or write tools. Never review your own work and call it independent.
- `bun run pr:ready` is the only way to mark ready. It refuses unless `--reviewed-sha` equals local `HEAD` and the PR head, runs `bun run check`, `test` and `build`, publishes the blast radius, posts the review evidence, then runs `gh pr ready`.
- Any commit after a review makes it stale. Push, then review the new head. After replaying the branch onto a moved main (a lease push to the same `ow/*` branch, see the git-guardrails skill), the new round reviews only the replay's difference: `git range-diff origin/main <old-head> HEAD`.
- Hooks always run; never skip them. When a hook or the gate fails, fix the cause. When the cause is outside the branch, stop and report it.
- Do not merge. The maintainer merges.

## Convergence

Severities are the ones in `.agents/skills/code-review/SKILL.md`: P0 security, data loss or corruption (user settings or files deleted or overwritten included), or release blocker; P1 likely functional bug, or a regression the diff introduces in behavior users rely on (one that silently hides, overrides or ignores user configuration is P1 however rare its trigger); P2 moderate issue; P3 polish.

1. P0 and P1 must reach zero. Fix them, push, review again.
2. With P0 and P1 at zero, stop after two clean rounds in a row (no new P0 or P1), or after three rounds in total.
3. Then handle every remaining P2 and P3:
   - In scope: fix it in the PR. A finding is in scope when the PR introduces or worsens it, when it sits in code the PR changes or in that code's direct callers or callees, or when the PR's goal needs the fix to work. A finding with a new part and an existing part is in scope as a whole. Never file an issue for a problem the PR introduces.
   - Out of scope but cheap: fix it in the PR anyway (boy-scout rule). A fix is cheap when all of these hold: about 30 changed lines or fewer outside tests, in files the PR touches or the same module; no product decision; no migration, schema or settings-format change, new dependency or public-contract change (IPC, Pi package API); no `packages/<name>/**` path the PR does not already change; and it comes with a test, or the usual docs checks cover it. Make it its own commit so the review can see it (the squash merge folds it in), and list it under **Also fixed** in the PR body Summary. It gets no changelog line of its own.
   - Needs a maintainer decision: ask in chat with the options and your recommendation, keep the item open, and do not mark the PR ready until the maintainer answers. File an issue only if the maintainer says to. A decision is needed only when two or more behaviors are valid, users would notice the difference, and no ADR, doc, `CONTEXT.md` entry or existing Pi or OpenWaggle behavior settles it. When one does, follow it and name it.
   - Already on `main`, in code the PR does not touch, and not cheap: file an issue (`gh issue create --label needs-triage`).
   - A P3 that is a real defect is handled like a P2: wrong behavior, a missing test for behavior the PR adds or changes, a doc, memory note or comment the PR made wrong or that is now wrong, a broken link. A P3 that is polish (naming, style, structure, an equally good alternative design) is accepted with a one-line reason and never filed.

A fresh reviewer almost always finds one more P3, so a review with zero findings at every severity never arrives. The round cap and the two-clean rule end the full review rounds. A fix made after the cap gets a short review of only its new commits. It does not restart the rounds, and its findings follow the rules above. If two short reviews in a row still find a P0, P1 or P2 in the fix commits, stop and ask the maintainer what keeps failing, with a recommended next step. Do not refactor for a P3 that is not a real defect.

## Workflow

1. Check the state. The tree must be clean and the branch pushed, and the PR must be a draft whose head is local `HEAD`:

   ```bash
   git status --short --branch
   gh pr view --json number,url,isDraft,headRefOid
   git rev-parse HEAD
   ```

   Ask before committing or pushing anything the maintainer has not seen.

2. Run a review round. Spawn a Worker with the `hive` tool, `agent: "standards-reviewer"` and `workspace: "share-parent"` so it reads this checkout. The definition carries the role, so the objective only names the change:

   > Review PR #N (`git diff origin/main...HEAD`) at HEAD `<full sha>`.

   It returns findings grouped P0, P1, P2, P3, each with file:line, what it breaks (a lint rule name, a check step or `no-cheating/<kind>`, or a `standards.md` section), and the impact, and ends with `reviewed-sha: <sha>`. When the definition is not listed (`hive` `agent_definitions_list`), spawn without it and paste the definition's body into the objective.

   Add the blast-radius focus areas when you have them (`.tmp/pr/blast-radius.md` from a previous run). Wait with `hive` `wait` (timeoutMs up to 270000, repeat as needed), read the result, and accept the Delegation so the Worker archives.

3. Check the result: the `reviewed-sha` line must equal `git rev-parse HEAD`. If it does not, the round does not count.
4. Fix every P0 and P1, commit, push, and run another round with a new Worker. Repeat until the review converges (above).
5. Write the review evidence to a file in the session scratch directory:

   ```markdown
   ## Independent review

   - Rounds: 3 (P0/P1 per round: 1/2, 0/0, 0/0)
   - P0 and P1: none open
   - P2 `src/x.ts:40` stale cache key: fixed in abc1234
   - P3 `src/y.ts:12` naming: accepted, matches the surrounding module
   - P2 `src/z.ts:88` error dropped on retry: already on main in code this PR does not touch, not cheap, filed as #512
   - P3 `docs/w.md:30` broken link next to a changed section: also fixed in def5678

   reviewed-sha: <full sha>
   ```

6. Mark ready:

   ```bash
   bun run pr:ready -- --reviewed-sha <full sha> --review-file "<absolute path>"
   ```

   `--dry-run` runs every check and the gate and writes `.tmp/pr/` files without touching GitHub. Gate logs land in `.tmp/pr/gate-<script>.log`; a failure prints the end of its log. The gate runs each step of the `test` script on its own (`.tmp/pr/gate-test-<step>.log`), so every tier runs even after an earlier one fails. Test steps use at most four workers (set `VITEST_MAX_WORKERS` to change it), and each test file a Vitest tier fails gets one rerun alone (`gate-test-<step>-rerun-<n>.log`; only a step whose whole command is one Vitest run): a busy machine times out tests that pass alone. The gate reruns nothing, and fails, when a failure line names no test file or there is an unhandled error; a file that fails again, or any other failed step, also fails it. Files that passed only alone are printed as a warning: check they are flakes and not a leak between files.

7. Report the PR URL, the blast-radius and review comment URLs, the rounds, how each P2 and P3 was handled (also-fixed items included), and the gate result.
8. Load `.agents/skills/babysit/SKILL.md` and run it on this PR in the same session, without waiting for the maintainer.

## When Hive is not available

Ask the maintainer for a reviewed SHA from their own review, or for "I reviewed it, mark ready", in which case use the current `HEAD` and say so in the evidence file.
