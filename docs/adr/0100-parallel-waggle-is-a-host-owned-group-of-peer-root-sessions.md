---
status: accepted
---

# Parallel Waggle is a Host-owned group of peer root Sessions

**Waggle** now has two modes. **Sequential Waggle** stays what it was: two agents take turns
inside one Pi session through `@openwaggle/pi-waggle`, so ADR 0004's split between the portable
core and the Pi adapter is unchanged. **Parallel Waggle** sends one message to several models at
once. Each **Attempt** is an ordinary root Session, optionally in its own **Session worktree**. The
Session Host records the group in SQLite (`parallel_waggle_groups` and
`parallel_waggle_members`) and owns its status, its automatic **Fusion** and its **Keep**. The
renderer only shows the group and sends commands to it.

We chose a peer group over a Hive with a Queen and one Worker per model. A Hive is delegation
that an agent orchestrates. A Parallel Waggle is a comparison that the person owns, and each
Attempt may still spawn its own Workers. Putting the group in the Host lets an automatic Fusion
survive a reload or a closed window. OpenChamber ties its version of this to a browser tab and
loses it on reload.

A **Fusion** Session is an ordinary root Session from the moment it starts. It opens straight
away and the person keeps working in it. **Keep** is optional cleanup that archives the other
members. When Attempts changed code, a code Fusion snapshots each Attempt's worktree to a hidden
ref and builds the merge in a fresh managed worktree at the group's base commit. The diffs go
into the prompt when they fit in 10% of the Fusion model's context. Otherwise the Fusion model
reads them with git.

## Keep and worktrees

ADR 0060 says archiving never removes a worktree by itself. Keep follows that rule. A worktree
with no changes is removed at once, because it holds nothing to lose. A worktree with changes
stays on disk, recoverable from the archived Session. The Keep confirmation offers an unchecked
**Also remove other worktrees** checkbox. When the person ticks it, each of those worktrees is
snapshotted to a hidden ref and then removed. The ref is
`refs/openwaggle/turn-checkpoints/<session id>/parallel-waggle-snapshot`. It sits inside the
Session's checkpoint namespace, so it is deleted along with the Session's turn checkpoints. A
snapshot does not hold everything a worktree can: submodule work, nested repositories and files
with skip-worktree or assume-unchanged edits are left out. A worktree with any of those is
therefore kept even when the box is ticked, and the confirmation result says why.

## Recovery

The group and one row per planned member are written in one transaction before any Session
exists. Each member then launches with the key `parallel-waggle:<member id>`, so launching again
at startup, or from the periodic sweep, never creates a duplicate Session. An automatic Fusion
starts at most once per group, guarded by a claim in SQLite that records the Fusion member it
planned, so deleting that Fusion's Session never lets the group fuse again. Listing or reading a
group never starts anything: only commands and the Host's background upkeep do. Member rows are deleted with their
Session, while archived and detached members stay in the group as history.

## Saved setups

A Sequential **Pair** keeps its existing preset storage. A **Lineup** is a named set of models,
each with a thinking level and a number of Attempts, stored next to the pairs. A Parallel Waggle
in the composer always starts empty. Picking a Lineup only fills in the models, and changes made
in the composer apply to that one message. Where Attempts run and whether a Fusion starts
automatically are page-wide defaults on the Waggle Mode page, not part of a Lineup.

## In the composer

The Waggle controls are a band inside the composer card, not a dock above it. The session setup
dock (project, checkout, branch) and the queue stay fused to the card as they are for a plain
Session, and the A/B prompt tabs sit in the card above the editor. For a Parallel Waggle, the
setup dock's "Current checkout" is replaced by where Attempts run (**Separate worktrees** or
**Shared folder**), because a group has no single checkout. The choice overrides the page default
for that one message. **Fuse later** or **Auto-fuse** is a compact control at the end of the band.
A Sequential Waggle and a plain Session keep "Current checkout".

## Sequential stop rule

The radio choice between "Consensus" and "Manual" is replaced. A pair now has a **Max turns**
stepper, always enforced, and a **Stop early on agreement** toggle, on by default. Agreement is
detected when both agents call the new `waggle_agree` tool. The existing text heuristic stays as
a cautious fallback. No extra judge model is used.

## Bundle impact

- Parallel Waggle's main bundle budgets change against origin/main (57772d4d2, after ADR 0076 and the later budget reclaim), each by whole quanta: `main.startup.<entry>.bytes` (gui, session-host, hive, run, mcp) from 9,895,936 to 10,027,008 (+2 × 65,536), `main.startup.host-node.bytes` from 9,502,720 to 9,568,256 (+1 × 65,536), `main.startup.cli-node.bytes` from 9,240,576 to 9,764,864 (+8 × 65,536), and `main.startup.modules` from 5,232 to 5,296 (+4 × 16), for the Parallel Waggle Host group service, schemas, adapters and upkeep (git snapshot and removal checks stay inside the lazy `workspace-handoff-module.js`). The line does not open with "The main bundle's budgets" because the budget chain of ADR 0089 tests those from `CHANGES_AFTER_ADRS`, where this growth is the last entry.

## Considered Options

- A Hive Queen with one Worker per model. Rejected: the comparison would turn into delegation,
  Keep would have to break up a Hive, and Attempts could no longer spawn their own Hives cleanly.
- Group state owned by the renderer, as OpenChamber does. Rejected: an automatic Fusion would
  stop working after a reload, and the CLI and MCP could not see the group.
