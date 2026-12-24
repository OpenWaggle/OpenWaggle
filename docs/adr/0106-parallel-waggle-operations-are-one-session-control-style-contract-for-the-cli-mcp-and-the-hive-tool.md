---
status: accepted
---

# Parallel Waggle operations are one Session Control style contract for the CLI, MCP and the hive tool

Parallel Waggle (ADR 0100) was driven by the window alone, through `parallel-waggle-ui-v1`, a `gui-only` Host UI
channel. v1.1 lets other callers start and read a group: the `openwaggle waggle` CLI, an `openwaggle_waggle` MCP tool
next to `openwaggle_hive`, and Parallel Waggle actions on the agent's `hive` tool. The maintainer's decisions are in
[the v1.1 spec](../specs/parallel-waggle.md#v11-scope); this ADR records how they are built.

## One contract, one service

`parallel-waggle-v1` is a Local Session contract of protocol revision 40 (unreleased, so the revision stays). Its nine
operations are `run`, `wait`, `read`, `fuse`, `keep`, `list`, `archive`, `rename` and `retry`. `detach` and "add model"
stay in the window. The schemas are in `src/shared/schemas/parallel-waggle-operations.ts`, and one application service,
`executeParallelWaggleOperation` (`src/main/application/parallel-waggle/`), answers every caller. It calls the
`ParallelWaggleService` commands the window already uses, so a group is the same whoever starts it. The CLI, the MCP
tool and the hive tool build the same command and differ only in how they wait.

A rejected outcome carries a code that is in the Session Host's refusal table (ADR 0063), so its error kind and the
CLI exit status come from the table: `models-required`, `lineup-not-found`, `lineup-ambiguous`, `prompt-required`,
`project-required`, `source-not-eligible`, `message-not-found` and `message-not-resendable` are new.

## Authorized like launching a Session

The contract is not `gui-only`. It classifies as `parallel-waggle-v1`, which the generic capability check skips,
because the service authorizes each operation itself, with the capabilities of the same act on a Session:

| Operation | Capabilities |
| --- | --- |
| `run`, `fuse` | `sessions:create`, `sessions:start` (and `sessions:read` for `run` with `fromSession`) |
| `wait`, `read` | `sessions:read` |
| `list` | `sessions:discover` |
| `keep`, `archive`, `rename` | `sessions:organize` |
| `retry` | `sessions:message` |

`authorizeTargetForCaller` checks them against every project and Session an operation reaches, so a scope that does not
include a project or a member Session refuses with `target_scope_denied`, and a missing capability with
`capability_denied`. A group is reachable when every member is. `openwaggle mcp serve` offers the tool only with the
grants of `run`, lists the operations its other grants allow, and checks the `--workspace` scope of `projectPath`. The
agent's `hive` tool offers the actions the same way, from the session's capabilities. Only the person (or a Scheduled
task acting for them) may start a group in a Chat, as only they make a Chat (ADR 0076).

A group keeps the caller's limits. An agent, a profile or a schedule that starts a group holds an Authorization ceiling
(`ask-for-approval` or `yolo`), a set of capabilities and a scope (an MCP profile scoped to a project, an agent scoped
to its own project). `hive launch` hands the Session it makes exactly those: the capability restriction, the authority
snapshot scope and the ceiling. The Attempts, the forks of Ask other models, the Fusion and every retry are made by the
Host's own desktop caller, which would otherwise be a person with no limits, whose Sessions carry a catalog-wide scope
and every capability. So the group stores the three (`parallel_waggle_groups.authorization_ceiling` and
`authority_json`, migration 104; NULL is a person's group, held to nothing), and every nested launch, fork and message
is made by the desktop caller held to them (`localUserWithinLimits`, the Scheduled task mechanism), so the Attempt
stores the scope and capabilities `hive launch` would give it. Only a `restart` (a retry, the release of an Attempt
the Workspace setup held, and the first message of an Ask fork) adds `sessions:message`, which a caller that may create
and start Sessions does not necessarily hold; a launch, including the sweep's relaunch of a planned member, adds
nothing. The caller's working directory is stored too, so the lifecycle moves the roots of an agent's scope to the new
Session as it does for `hive launch`.

A group only ever narrows, and what a command narrows depends on what it does. A `retry` only sends an Attempt its
prompt again and needs `sessions:message` and nothing else, so it narrows the ceiling alone: taking its capabilities and
scope (a message-only caller scoped to one Session) would strip the `sessions:create`, `sessions:start` and project
reach every later nested launch of the group makes (a window Fuse, **Add model**, the automatic Fusion, the sweep's
relaunch), which the lifecycle would refuse, leaving a planned member `preparing` for good. A person's group, which has
no authority, never takes one from a retry. A `fuse` makes a Session, so its caller must reach the group's project as
well as every member (`hive launch` checks the project the same way: a caller scoped to the members' Session ids is
refused up front), and it narrows the ceiling, the capabilities both hold and the scope both name; both hold create and
start, so the launches that follow keep what they need. A wider caller never widens the group. The hold is written only
once the nested send or launch is not refused, so a refused fuse or retry changes nothing (a launch the Host defers
stays planned, so its hold is kept for the sweep that repeats it). The automatic Fusion, the sweep and a relaunch use the
stored hold.

The hold is a snapshot. It is the caller's limits at the time it acted, not a live reading of its profile, so revoking or
narrowing a profile afterwards does not stop the group's sweep relaunch or its automatic Fusion; they run under what the
group stored. A Scheduled task re-checks `profile_revoked` on every firing because it starts new work on its own for
good; a group is bounded (2 to 16 Attempts) and only finishes what its caller already started, so it does not. Two
limits: the Attempt records `gui:local-user` as its origin caller, not the profile's id, and a Chat group is refused for
any caller with a scope (only the person makes a Chat).

A `--from-session` source that a caller reaches only through a
derived grant (a Hive's grants) passes the operation's own check, but the nested fork runs as the desktop caller held to
the group's stored limits, whose scope does not include a grant derived from a Session, so the nested authorizer refuses
it: the ask fails closed, with nothing forked, instead of widening the caller's reach.

A `run` whose idempotency key an earlier group already holds is refused unless the caller reaches every member of that
group, before the service replays it (a replay sends again what the first try left unsent). A brand-new group's members
are Sessions in the project the caller reaches, or the source it reads, which `run` checks before it makes anything.

A Session can ask other models while no member row holds it. Any row holds it, so a Session that stays in a group's
history (after Keep, a detach or an archived group) is refused with `source-not-eligible` and told to fork it first: the
unique index on `session_id` stays as ADR 0100 has it, and history stays history. The insert re-checks inside its own
transaction, so two concurrent asks end with one group and an archived set of forks for the other. An ask whose every
new Attempt fails its first send ends the group and deletes it with its members, so the source Session is free for a
later ask. The forks are made under keys derived from the command's idempotency key, so asking again with the same key
reuses the archived forks: after this refusal the caller uses a new key.

`list`, `run`, `fuse` and the other mutating outcomes carry the group's prompt and Attempt replies, so they leave out
`promptText`, the variants and the excerpts unless the caller holds `sessions:read` for every member. `read` is bounded
at 100,000 reply characters in all.

## Peer sessions, no link, no wake

An agent that starts a group is not its Queen. Attempts are peer root Sessions as ADR 0100 says, the group records no
caller, and nothing wakes the agent when the group settles. The agent, the MCP client and the CLI poll. `read` answers
now with `settled` and each member's last reply (at most 20,000 characters, and at most 100,000 in all: a group of many
members gets an equal share each, cut with an ellipsis). `wait` polls the same
view every 2 seconds up to `timeoutMs` (default 600,000; the hive tool allows at most 270,000), stops looking when the
connection that asked for it goes away, and answers with `timedOut`. The CLI `run` waits by default
and prints what `read` prints, exits 7 when its wait runs out, and `--no-wait` prints the group as it started and returns. A `needs-you` Attempt counts as settled. MCP and the hive
actions return at once.

## Choosing the models

`run` takes `models` (`provider/model` with an optional `xN`), or `lineup` (a name or an id; a name two lineups share
refuses with the matches), else the default lineup, else it fails with "Name models with --models or --lineup, or set a
default lineup". The default lineup is the project's inside a project, else the person's, and a default that names a
lineup outside the scope resolves to none (ADR 0103). A group has 2 to 16 Attempts.

## Ask other models from `run --from-session`

`run --from-session <id> [--message <node id>]` is Host-side, so the window's **Ask other models** can reuse it. The
source must be a root Session, not an Attempt, a Fusion or a Worker, in no group, with no Run, no pending request and no
running descendant. The message is the latest of the person's on the active branch, or the one named, and it must not
carry attachments yet. The source joins as an Attempt. Each new Attempt forks the source before the message
(`fork --position before`), gets its own worktree from the nearest Turn checkpoint above the message that holds a snapshot (ADR 0011). When the turn
directly before the message has none, an older turn's snapshot is used, and what the turns in between changed is not in
the worktree. With no snapshot at all the base is the project's current commit, not the source Session's own branch.
The outcome does not say which base was used, and the Attempt's diff shows what its model changed from there and then gets the message again on its own model, four sends at a time. The forks
are made one after another. When one fails, the forks made so far are archived and no group is created. An Attempt
whose send the Host refuses becomes a failed member that leaves the group.

A fork of a Chat is a new Chat. `fork` of a Session that owns a Chat folder now makes a Chat folder of its own, named
from its source's title, and records the same folder ownership as a create. Only the person may do it, as for any Chat.
A Worker of a Chat still cannot be forked.

## Bundle impact

Measured on origin/main `8bb901846` (after #719, #724, #720, #729, #731 and #723) and on this branch rebased onto it,
each with `OPENWAGGLE_DEV_SLUG=perf-budgets bun run build` and not rounded:

| Budget | main | This change | Budget before | Budget now |
| --- | --- | --- | --- | --- |
| `main.startup.<entry>.bytes` (window, Session Host, hive, run, mcp) | 10,151,240 | 10,208,912 | 10,158,080 | 10,223,616 (+1 × 65,536) |
| `main.startup.host-node.bytes` | 9,689,555 | 9,730,654 | 9,699,328 | 9,764,864 (+1 × 65,536) |
| `main.startup.cli-node.bytes` | 9,452,069 | 9,493,131 | 9,502,720 | 9,502,720 (no change) |
| `main.startup.modules` | 5,321 | 5,348 | 5,328 | 5,360 (+2 × 16) |
| `main.boot.bytes` | 26,602 | 26,696 | 26,624 | 26,880 (+1 × 256) |

The CLI's entry needs no raise of its own: #723 raised `main.startup.cli-node.bytes` to 9,502,720 for `openwaggle update`,
and the `waggle` CLI fits under it (9,493,131 bytes, 9,589 below the budget).

`main.lazy-modules.bytes` (11,636,555) and the other budgets do not change. The growth is the contract's schemas, the operation
service, the Ask forks, the `waggle` CLI, the MCP tool and the hive actions. The chain of budget changes in
`scripts/__tests__/adr-budget-chain.test-support.ts` records each step from #719's values.

Own-source lazy modules (`main-bundle.md`) were tried, as far as measuring what they could save. #719 took the server CLI
commands out of their lazy module because a 49 KB file is not what one is for, so the `waggle` CLI (22 KB of source) is no
fold-in candidate any more: a lazy module of its own would cost a loader, a file name module, a peer slot and a peer list
for about 11 KB. The measurement, with the code stubbed out so that a lazy module would cost nothing:

| Stubbed out | Window | Session Host | CLI |
| --- | --- | --- | --- |
| `waggle` CLI, MCP tool, operations service, Ask forks and hive `waggle_*` payload, all at once | 10,169,507 | 9,706,752 | 9,422,512 |
| Budget before | 10,158,080 | 9,699,328 | 9,437,184 |

Even free, five lazy boundaries leave the window 11,427 bytes, the Session Host 7,424 bytes and the module count 3 over
the budgets #719 left. Only the CLI would fit (14,672 under), and only if all five existed. Measured one at a time on the
tree before #719 the largest was the operations service (the Host entry -10.7 KB, the CLI's -10.2 KB), the MCP tool was
-2.8 KB and the Ask forks and hive payload together -10.4 KB on the Host. None was built, and no raise is dropped.
Each growth was re-measured and not trimmed.

### Amendment: the window's Ask other models and the default Lineup (v1.1, slice 3)

The window's **Ask other models** (a message action, a lazy picker) and the Waggle Mode page's default Lineup marks add
four preload methods and four revision-40 channels (`ask-other-models`, `get-default-lineups`, `set-default-lineup`,
`list-held-sessions`), and the renderer code of the action. Measured on origin/main `1c99fde03` and on this branch, each
with `OPENWAGGLE_DEV_SLUG=perf-budgets bun run build` and not rounded:

| Budget | main | This change | Budget before | Budget now |
| --- | --- | --- | --- | --- |
| `preload.bytes` | 27,645 | 27,885 | 27,648 | 27,904 (+1 × 256) |
| `renderer.initial.bytes` | 2,022,840 | 2,026,282 | 2,023,424 | 2,031,616 (+1 × 8,192) |
| `renderer.chat-surface.bytes` | 879,135 | 880,768 | 880,640 | 884,736 (+1 × 4,096) |
| `renderer.initial.entry.bytes` | 234,399 | 234,465 | 234,496 | 234,496 (none) |
| `renderer.assets.files` | 583 | 583 | 584 | 584 (none) |
| `renderer.chat-ready.requests` | 144 | 143 | 144 | 143 (ratcheted, -1) |
| `renderer.chat-ready.chunks` | 138 | 137 | 138 | 137 (ratcheted, -1) |

`main.*`, `renderer.assets.bytes` and the other budgets do not change. The picker is one lazy chunk, and it adds no chunk to
the first load. A first build that imported the picker's helpers from the first load's own modules (the providers'
model list and icons, the group and Lineup queries, the navigation hook, the error-message helper) measured +10 requests,
+9 chunks and +10 files: Rolldown splits every module that a lazy entry and several first-load chunks both reach into a
chunk of its own, and the first load then imports it. So `AskOtherModelsDialog` now imports only react, lucide and
leaf `shared/ui` components, and takes everything else as props from `AskOtherModelsHost`, a first-load component that
holds the one `import()` site. `scripts/__tests__/renderer-ask-other-models-chunk-imports.unit.test.ts` fails a change
that gives the picker an import outside that set. The remaining growth of the first load is the action's own code: the
button (+0.6 KB in `UserMessageBubble`), the eligibility rule and hook (about 1.4 KB), the host that reads the models and
the default Lineup (about 1.4 KB), and the row context's callback. It is not trimmed further: each piece is the work
the window does before the picker exists.

Review round 1 of PR #737 added code to the first load and the Host (the file reason on the message action, the reset of
an open request, the stale-default skip, the project-only rule and the default clear on delete, a held-Session check in
the group event, the pop-out mount), and none of it raised a budget. Re-measured on this branch with
`OPENWAGGLE_DEV_SLUG=perf-budgets bun run build`: `renderer.initial.bytes` 2,026,666 (+384 against the table above, 4,950
under its budget), `renderer.chat-surface.bytes` 881,046 (+278, 3,690 under), `preload.bytes` 27,885 (equal),
`renderer.initial.entry.bytes` 234,465 (equal), `renderer.chat-ready.requests` 143 and `.chunks` 137 (equal),
`renderer.assets.files` 583 (equal), `main.startup.gui.bytes` 10,211,376 (12,240 under its budget) and
`main.startup.host-node.bytes` 9,732,922 (31,942 under). Every budget in `performance/perf-budgets.json` is unchanged and
`bun scripts/perf-gate/budgets.ts check` passes. The picker's chunk still imports only react, lucide and leaf `shared/ui`
components (`renderer-ask-other-models-chunk-imports.unit.test.ts`).

## Considered Options

- Extend `parallel-waggle-ui-v1` and let a `gui-only` check stand. Rejected: the CLI, MCP and the agent are not the
  window, and a gui-only channel would need its own authorization story beside Session Control's.
- Wake the agent that started a group when it settles, with a "started by" link. Rejected by the maintainer for v1.1
  (decision 2): a group is the same whoever starts it, and polling is enough.
- Make `run` wait in the Host. Rejected: a Host call that holds a socket for minutes needs a timeout of its own, and
  the CLI already has a wait loop for runs. `wait` is a bounded poll the caller repeats.
