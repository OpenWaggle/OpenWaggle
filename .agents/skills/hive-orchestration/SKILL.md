---
name: hive-orchestration
description: Hive rules for this repository, covering which Agent definition and workspace fit a Worker and how its work comes back. Use before spawning a Worker or splitting work between explorer, implementer, reviewer and qa.
---

# Hive orchestration

How a parent Session runs Workers in this repository. The parent is usually the Queen. An
`implementer` that splits its task is a parent too, and these rules apply to it.

The parent keeps the plan, the conversation with the maintainer, and every commit on the PR
branch. It checks each result itself before it builds on it.

## Roles

The definitions live in `.agents/agents/`. Spawn with `agent: "<name>"`.

| Role | Use it to | Model | Edits code | May spawn |
|---|---|---|---|---|
| `explorer` | Find where and how something works, with `file:line` evidence | Haiku | No | No |
| `implementer` | Build one scoped change with its tests | Gemini 4 Neon | Yes | Any role |
| `reviewer` | Review a diff against `.agents/standards.md`, P0 to P3 | Sonnet | No | No |
| `qa` | Verify a change in the real hidden Electron app, with screenshots | Sonnet | No | No |

There is no planner, docs writer, test writer or debugger role. Planning needs the maintainer, so
the parent does it. The others are an `implementer` whose task names a skill: `write-docs`, `tdd`
or `diagnose`.

`implementer` runs on Gemini 4 Neon (`google-ai-ultra/gemini-4-neon`); from Anthropic, use only
Sonnet (`anthropic/claude-sonnet-5-5`) and Haiku (`anthropic/claude-haiku-5-5`), never Opus unless
the maintainer asks.

Pass `model` on a spawn only when the maintainer asks for another model, or for a short review of
a few commits, which runs the `reviewer` on `anthropic/claude-haiku-5-5`.

## Before you spawn

Do the work yourself when briefing a Worker would take longer than the work. A Worker starts with
none of your conversation, and an implementer is a Gemini 4 Neon Session.

The definition carries the role, so the objective holds only the task:

- the goal, and how you will judge it done;
- the files or areas it covers, and the ones it must leave alone;
- decisions already made, with the ADR, doc or maintainer answer that made them;
- the skills to load;
- for an implementer, the workspace line from the next section.

## Pick the workspace for each spawn

| | `share-parent` | `new-worktree` |
|---|---|---|
| Sees your uncommitted work | Yes | No, it starts from a ref |
| Its edits | Land in your checkout | Stay on its branch until you bring them over |
| Start cost | None | `bun install` in the new worktree |
| Checks and tests | Run against everyone's edits | Isolated |

Use `share-parent` for one implementer at a time, for work that builds on uncommitted changes, and
for an `explorer`, `reviewer` or `qa` that must see the current tree.

Use `new-worktree` for implementers that run in parallel when their files could overlap or their
checks would break each other, and for a task that becomes its own branch and PR. Commit or hand
over what it needs first, because it will not see your uncommitted work.

Two implementers may share a checkout only when their files are disjoint and no contract between
them is still changing. Land the shared contract first, for example the IPC type both sides use.
Then check `hive` `delegations_conflicts` for overlapping claims.

End every implementer task with one of these lines:

> Workspace: you share my checkout. Do not commit.

> Workspace: your own worktree from `<ref>`. Commit locally, never push, report the SHA.

## Bring the work back

Work from `share-parent` is already in your tree.

Work from a worktree comes back through the commit the implementer reports. Bring it into your
checkout as a patch, so it joins your tree the way shared work does: uncommitted, with the index
untouched and your own uncommitted edits kept.

```bash
git diff --binary "$(git merge-base HEAD <sha>)" <sha> | git apply
```

Add `-- <path>` to the diff to take part of the work. When a hunk lands on lines you changed, the
patch stops and changes nothing: apply the rest with `--exclude=<path>` and merge that file by
hand from `git show <sha>:<path>`, since you see every piece. `git cherry-pick --no-commit <sha>`
gives conflict markers instead, but it stages what it picks and refuses to start while a file the
commit touches has uncommitted changes.

Never push a Worker's branch. The commits on the PR branch are the ones the `pr` skill makes with
the maintainer's approval.

## After a Worker submits

1. Read the result, then the diff. The summary is the Worker's account of the diff.
2. Run `bun run check:changed` and `bun run typecheck` on the combined tree yourself. Pieces built
   apart have only been checked apart. Do not run test tiers or `verify`: the pre-push hook runs
   the unit tests the combined change affects and CI runs every tier (ADR 0098). Agents may run
   alone, with `--maxWorkers=1`, the one test file they are writing, or the one a hook or CI
   reported failing.
3. Spawn `qa` when the change touches the renderer, the preload, IPC or interactive main-process
   behaviour. Its result must end with `app: stopped`.
4. Leave full review rounds to the `ready` skill, which reviews the PR's exact head. Spawn a
   `reviewer` earlier only for a risky piece such as a migration, an authorization change or a
   path that can lose data. A review is stale after the next commit.
5. Accept the Delegation, or send it back with `delegation_request_revision` and feedback the
   Worker can act on without your context.

A Worker in `needs_attention` is waiting for an answer. Give it one when an ADR, a doc or
`CONTEXT.md` settles the question, and name that source. Otherwise ask the maintainer, as
`AGENTS.md` says for product decisions.

Wait with `hive` `wait` (`timeoutMs` up to 270000, repeated). Do not poll transcripts.

## Hidden QA apps

- Three hidden apps can run on the machine at once, on CDP ports 9223 to 9225. Each takes about
  650 MB once idle and about 2 GB while it starts. A fourth launch fails with
  `No hidden Electron QA port is free`.
- Apps started from one checkout start one after another. The launcher waits for the other to
  become ready.
- In one checkout, the pre-push hook (`verify`'s `native-node` step) builds the native modules for
  Node, and `bun run dev:debug` and `bun run build` build them for Electron. A push and a hidden
  app that start together rebuild them under each other. Run `qa` after the implementers in that checkout have finished.
- A second app that starts in a checkout rebuilds `out/` for a few seconds. An app already running
  there can fail to load a lazy module in that window. Treat one odd failure right then as a retry.
- A `qa` Worker stops its own app. After one was interrupted or failed, stop its app with
  `bun run dev:debug:stop <port>`. `--all` stops every hidden app started from the checkout,
  other `qa` Workers' included, so use it only when none of them is running there. Both fail if
  anything is left.

## Splitting below you

An implementer may spawn any role and owns what it spawns. It gives its Workers files that do not
overlap, brings their work together, checks the combined result and submits one result. You
therefore get one result for each task you hand out. An implementer that another implementer
spawned does not split again: it reports how it would cut its piece. Cut tasks so an implementer
rarely needs to split, and cut again yourself when one reports that its piece is too big.
