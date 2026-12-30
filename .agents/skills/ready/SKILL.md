---
name: ready
description: Take a draft GitHub PR to ready for review. Use on /ready or when asked to mark a PR ready. Runs fresh-context review rounds in Hive Worker Sessions until the review converges, then bun run pr:ready gates, publishes the blast radius and review evidence, marks the PR ready, and hands off to babysit.
---

# Ready

Move a draft PR to ready for review once an independent reviewer has reviewed its exact head.

## Rules

- The reviewer is a fresh Hive Worker Session created from the `reviewer` Agent definition (`.agents/agents/reviewer.md`), with no memory of writing the code. It reviews against `.agents/standards.md`, reports only, and has no edit or write tools. Never review your own work and call it independent.
- `bun run pr:ready` is the only way to mark ready. It refuses unless `--reviewed-sha` equals local `HEAD` and the PR head, runs `bun run check` and `build`, publishes the blast radius, posts the review evidence, then runs `gh pr ready`.
- For PRs touching visible renderer UI (`src/renderer/src/features/**/components/**` or `src/renderer/src/shared/ui/**`, excluding tests), hidden Electron QA (`bun run dev:debug`, `.agents/skills/electron-qa/SKILL.md`) and inspecting captured screenshots against the visual polish checklist (`docs/agents/design.md#visual-polish-checklist`) are mandatory before `bun run pr:ready`. `bun run pr:ready` enforces an `## Electron QA` section in `--review-file` stating each checklist item against the screenshots, or `N/A: <reason>` for non-visual refactors.
- Any commit after a review makes it stale. Push, then review the new head. After replaying the branch onto a moved main (a lease push to the same `ow/*` branch, see the git-guardrails skill), the new round reviews only the replay's difference: `git range-diff origin/main <old-head> HEAD`.
- Hooks always run; never skip them. When a hook or the gate fails, fix the cause. When the cause is outside the branch, stop and report it.
- Do not merge. The maintainer merges. The one exception is the Session running the `dependency-bump` skill, for the PR it opened from its own `ow/deps-YYYY-MM-DD` branch: it merges under that skill's rules. A Session that only runs `ready` never merges.

## Convergence

Severities are defined in `.agents/skills/code-review/SKILL.md`. Read them there; this skill does not restate them.

1. P0 and P1 must reach zero. Fix them, push, and run another full round. If three full rounds in a row each find a P0 or P1, stop and ask the maintainer what to do. Say what keeps failing and what you recommend.
2. With P0 and P1 at zero, the full rounds end after two clean rounds in a row (no new P0 or P1), or after three rounds in total.
3. Then handle every remaining P2 and P3 with the first rule that fits:
   - **Wrong or not applicable.** Record why, with the file, line or test that shows it, and change nothing.
   - **In scope: fix it in the PR.** A finding is in scope when the PR introduces or worsens it, when it sits in code the PR changes or in that code's direct callers or callees, or when the PR's goal needs the fix to work. A finding with a new part and an existing part is in scope as a whole. Never file an issue for a problem the PR introduces. If an in-scope fix is too large for this PR, for example because it needs a migration, ask the maintainer in chat with the options and your recommendation, keep the item open, and do not mark the PR ready until they answer.
   - **Out of scope but cheap: fix it in the PR anyway.** A fix is cheap when all of these hold:
     - about 30 changed lines or fewer outside tests, in files the PR touches or in the same module;
     - no product decision;
     - no migration, schema or settings-format change, no new dependency, and no change to a public contract such as IPC or the Pi package API;
     - no `packages/<name>/**` path the PR does not already change;
     - a test covers it, or the usual docs checks do.

     Make it its own commit so the reviewer sees it apart from the rest. The squash merge folds it into the PR's changelog line, so it gets no line of its own. List it under **Also fixed** in the review evidence and in the Summary of the PR body. To edit the body, start from `gh pr view <n> --json body`, keep the blast-radius section between its markers, and save it with `gh pr edit <n> --body-file <file>`.
   - **Needs a maintainer decision: ask in chat.** A decision is needed only when two or more behaviors are valid, users would notice the difference, and nothing settles it already. An ADR, a doc, a `CONTEXT.md` entry or existing Pi or OpenWaggle behavior settles it: follow that source and name it. Otherwise, give the maintainer the options and your recommendation, and keep the item open. Do not mark the PR ready until the maintainer answers. File an issue only if the maintainer says to.
   - **Already on `main`, in code the PR does not touch, and not cheap: file an issue** with `gh issue create --label needs-triage`.

   A P3 that is a real defect follows the same rules as a P2. Real defects are wrong behavior, a missing test for behavior the PR adds or changes, a doc, memory note or comment that is wrong, and a broken link. Every other P3 is polish: naming, style, structure, or an equally good alternative design. Accept polish with a one-line reason. Never file it.

A fresh reviewer almost always finds one more P3, so a review with zero findings at every severity never arrives. The full rounds end by the rules above. After them, every commit that fixes a finding gets a short review of only the new commits (Workflow step 5), never another full round:

- Handle each finding of a short review by the rules above. A P0 or P1 found there is always in the new commits: fix it, or show it is wrong with evidence. The next short review checks the fix.
- The short reviews end when one finds nothing to fix.
- Stop and ask the maintainer when two short reviews in a row find a P0, P1 or P2. Also stop after three short reviews in total. Say what keeps failing and what you recommend.
- Do not refactor for a P3 that is not a real defect.

## Workflow

1. Check the state. The tree must be clean and the branch pushed, and the PR must be a draft whose head is local `HEAD`:

   ```bash
   git status --short --branch
   gh pr view --json number,url,isDraft,headRefOid
   git rev-parse HEAD
   ```

   Ask before committing or pushing anything the maintainer has not seen.

2. Run a review round. Spawn a Worker with the `hive` tool, `agent: "reviewer"` and `workspace: "share-parent"` so it reads this checkout. The definition carries the role, so the objective only names the change:

   > Review PR #N (`git diff origin/main...HEAD`) at HEAD `<full sha>`.

   It returns findings grouped P0, P1, P2, P3, each with file:line, what it breaks (a lint rule name, a check step or `no-cheating/<kind>`, or a `standards.md` section), and the impact, and ends with `reviewed-sha: <sha>`. When the definition is not listed (`hive` `agent_definitions_list`), spawn without it and paste the definition's body into the objective.

   Add the blast-radius focus areas when you have them (`.tmp/pr/blast-radius.md` from a previous run). Wait with `hive` `wait` (timeoutMs up to 270000, repeat as needed), read the result, and accept the Delegation so the Worker archives.

3. Check the result: the `reviewed-sha` line must equal `git rev-parse HEAD`. If it does not, the round does not count.
4. Fix every P0 and P1, commit, push, and run another round with a new Worker. Repeat until the full rounds end (Convergence steps 1 and 2).
5. Handle the remaining P2 and P3 findings (Convergence step 3). If that adds commits, push them and run a short review with a new Worker. The objective names only the new commits:

   > Review commits `<last reviewed sha>..HEAD` of PR #N at HEAD `<full sha>`.

   Its `reviewed-sha` must equal HEAD, as in step 3. Repeat until a short review finds nothing to fix, or stop as Convergence says.

6. Write the review evidence to a file in the session scratch directory. Include `## Electron QA` whenever the PR touches visible renderer UI (`src/renderer/src/features/**/components/**` or `src/renderer/src/shared/ui/**`, excluding tests):

   ```markdown
   ## Independent review

   - Rounds: 3 (P0/P1 per round: 1/2, 0/0, 0/0)
   - Short reviews: 1 (1111111..2222222: no findings)
   - P0 and P1: none open
   - P2 `src/x.ts:40` stale cache key: fixed in 2222222
   - P2 `src/z.ts:88` error dropped on retry: already on main in code this PR does not touch, not cheap, filed as #512
   - P3 `src/y.ts:12` naming: accepted, matches the surrounding module
   - P3 `src/v.ts:7` missing null check: wrong, `parseConfig` at `src/v.ts:3` never returns null
   - Also fixed: P3 `docs/w.md:30` broken link next to a changed section, in 2222222

   ## Electron QA

   - Ran hidden Electron QA (`bun run dev:debug`, CDP 9223) and inspected screenshots (`/tmp/.../light.png`, `/tmp/.../dark.png`); zero console errors.
   - Tokens & spacing: Pass — uses transcript spacing and colour tokens.
   - Edge clearance: Pass — nothing touches a container edge.
   - Aligned baselines: Pass — inline text, icons and controls sit on aligned baselines.
   - Light & dark: Pass — verified in Light and Dark.
   - Narrow & wide: Pass — verified at 360px and 1024px.
   - No clipped text: Pass — no clipped or overflowing text.
   - States: Pass — loading, error and recovery states consistent.
   <!-- Or, for a non-visual refactor with zero rendered change: -->
   <!-- - N/A: pure TypeScript prop rename with zero rendered change. -->

   reviewed-sha: <full sha>
   ```

7. Mark ready:

   ```bash
   bun run pr:ready -- --reviewed-sha <full sha> --review-file "<absolute path>"
   ```

   `--dry-run` runs every check and the gate and writes `.tmp/pr/` files without touching GitHub. The gate runs `bun run check`, then `bun run build`, and stops at the first that fails. Gate logs land in `.tmp/pr/gate-<script>.log`; a failure prints the end of its log. It runs no tests: the pre-push hook ran the unit tests each push affects, and CI runs every tier on the pushed head, so read the PR's checks for test results.

8. Report the PR URL, the blast-radius and review comment URLs, the rounds and short reviews, how each P2 and P3 was handled (also-fixed items included), and the gate result.
9. Load `.agents/skills/babysit/SKILL.md` and run it on this PR in the same session, without waiting for the maintainer.

## When Hive is not available

Ask the maintainer for a reviewed SHA from their own review, or for "I reviewed it, mark ready", in which case use the current `HEAD` and say so in the evidence file.
