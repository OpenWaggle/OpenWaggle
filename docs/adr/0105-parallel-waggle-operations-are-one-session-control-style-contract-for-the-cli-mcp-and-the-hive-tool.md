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
(`ask-for-approval` or `yolo`); the Attempts, the forks of Ask other models, the Fusion and every retry are started by
the Host's own desktop caller, which would otherwise be a person with no ceiling. So the group stores the ceiling
(`parallel_waggle_groups.authorization_ceiling`, migration 104; NULL is a person's group, held to nothing), every
nested launch, fork and message is held to it, and it only ever narrows: a later caller with a wider ceiling does not
widen it, and the automatic Fusion, the sweep and a relaunch use the stored one.

A Session can ask other models while no member row holds it. Any row holds it, so a Session that stays in a group's
history (after Keep, a detach or an archived group) is refused with `source-not-eligible` and told to fork it first: the
unique index on `session_id` stays as ADR 0100 has it, and history stays history. The insert re-checks inside its own
transaction, so two concurrent asks end with one group and an archived set of forks for the other.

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

- The main bundle's budgets change against origin/main (809c3cf31, after #726 and #733), each by whole quanta: `main.startup.host-node.bytes` from 9,699,328 to 9,764,864 (+1 × 65,536), `main.startup.cli-node.bytes` from 9,371,648 to 9,437,184 (+1 × 65,536), `main.startup.modules` from 5,296 to 5,328 (+2 × 16) and `main.boot.bytes` from 26,624 to 26,880 (+1 × 256), for the contract's schemas, the operation service, the `waggle` CLI, the MCP tool and the hive actions. Measured without rounding (`OPENWAGGLE_DEV_SLUG=perf-budgets bun run build`) the Host's Node entry loads 9,716,264 bytes (16,936 over the old budget, 48,600 under the new one), the CLI's Node entry 9,393,211 (21,563 over, 43,973 under), startup loads 5,321 modules (9 over) and `boot.js` is 26,686 bytes (62 over). The modules budget starts from 5,296 because #733's step to 5,312 (recorded in `CHANGES_AFTER_NEWEST_ADRS` before this change) is the first of the two steps. The window and the other startup entries load 10,138,017 bytes, 20,063 under the budget #733 set, so those budgets do not change. Own-source lazy modules (`main-bundle.md`) were tried, and measured where building one was not worth it:

- The `waggle` CLI (`waggle-cli*.ts`, 22 KB of source) is folded into the server CLI lazy module (`server-cli-module.js`, now 62.8 KB), which already holds the other command CLIs: it adds 9 peers (`cli-agent-refusals`, `session-cli-exit-status`, `local-session-client`, five shared modules (the Parallel Waggle constants, brand, settings, session-wait and session-link) and ts-match) and no file. It took 11,333 bytes from the window's and the CLI's entry (10,149,350 to 10,138,017; 9,404,545 to 9,393,211), and nothing from the Host's, which holds no command CLI. It is why the window's budgets do not move.
- The MCP tool (`openwaggle-mcp-waggle-tool.ts`) is not folded in. With it stubbed out the window's entry loses 2,767 bytes, the CLI's 2,766, the Host's none and 1 module, and a lazy file needs the nine operation schemas, `effect`'s `Schema` and four refusal helpers handed over as peers.
- The operations service (`executeParallelWaggleOperation`, the authorization, outcomes, inspection and run modules) is the Host's own code that the dispatcher reaches. With the dispatcher's import stubbed out, so that a lazy module would cost nothing, the Host entry loses 10,712 bytes, the CLI's 10,232 and startup 5 modules. That is under the 16,936 and 21,563 the entries are over, and a lazy module would give back its loader, its file name module and its peers (the ports, the authorization functions and the shared schemas it imports). It is not built.
- With the operations service, the Ask forks (`askOtherModels` in the group service) and the hive tool's `waggle_*` payload all stubbed out, the Host entry would reach 9,695,182 (4,146 under the old budget), the CLI's 9,380,135 (8,487 over) and startup 5,312 modules. Three lazy boundaries cannot fit in 4,146 bytes, and the CLI's budget would still rise, so none of the four raises goes away.

Each growth was re-measured and not trimmed (`scripts/__tests__/adr-0089-facts.unit.test.ts`, `ADRS_AFTER_CHANGES_AFTER_FINAL`).

## Considered Options

- Extend `parallel-waggle-ui-v1` and let a `gui-only` check stand. Rejected: the CLI, MCP and the agent are not the
  window, and a gui-only channel would need its own authorization story beside Session Control's.
- Wake the agent that started a group when it settles, with a "started by" link. Rejected by the maintainer for v1.1
  (decision 2): a group is the same whoever starts it, and polling is enough.
- Make `run` wait in the Host. Rejected: a Host call that holds a socket for minutes needs a timeout of its own, and
  the CLI already has a wait loop for runs. `wait` is a bounded poll the caller repeats.
