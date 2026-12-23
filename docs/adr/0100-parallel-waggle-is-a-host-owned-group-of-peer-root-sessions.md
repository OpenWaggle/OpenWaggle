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
therefore kept even when the box is ticked. The Keep result lists one reason per kept worktree
(`worktrees.keptReasons`), and the Overview shows a calm toast naming them when the person asked
for removal and some worktrees stayed.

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

## Amendment: v1.1

Parallel Waggle v1.1 adds callers other than the window (the `openwaggle waggle` CLI, an `openwaggle_waggle` MCP
tool and a `hive` action), "Ask other models" and a default lineup. None of them changes the model above: a group is
still a group of peer root Sessions however it starts. [The v1.1 spec](../specs/parallel-waggle.md#v11-scope) holds
those decisions, and Lineups and defaults now live in `waggle.json` ([ADR 0103](0103-waggle-settings-live-in-one-waggle-json-per-scope.md)),
and an earlier `parallel-waggle.json` is still read, below it, and never written.

## Bundle impact

- The main bundle's budgets change against origin/main (74f05a28c, after the Pi 1.11.0 dependency batch, #710), each by whole quanta: `main.startup.<entry>.bytes` (gui, session-host, hive, run, mcp) from 10,092,544 to 10,158,080 (+1 × 65,536), `main.startup.host-node.bytes` from 9,633,792 to 9,764,864 (+2 × 65,536) and `main.startup.modules` from 5,280 to 5,328 (+3 × 16), for the Parallel Waggle Host group service, its schemas, adapters and upkeep (about 88 KB of the Host's bundles; git snapshot and removal checks stay inside the lazy `workspace-handoff-module.js`). `cli-main.js` holds only 18 KB of that, so `main.startup.cli-node.bytes` stays at 9,437,184: the standalone build defines `__OW_STANDALONE_COMMANDS__`, so its runtime holds stand-ins for the group services instead of the service, its adapters and the Host operations they reach (`runtime-wiring.ts`), which cut 480 KB out of the bundle. The renderer and preload budgets grow with the feature's own code, none of it deferred: `renderer.initial.bytes` from 1,892,352 to 2,007,040 (+14 × 8,192, the sidebar rows, the member strip, the group sync hook and the Overview and Model Selector the feature index pulls into the startup graph), `renderer.initial.entry.bytes` falls from 241,664 to 234,496 (−7 × 1,024: the entry chunk itself is smaller although the initial graph as a whole grows), `renderer.chat-surface.bytes` from 872,448 to 876,544 (+1 × 4,096), `renderer.assets.files` from 580 to 584 (+1 × 4), `renderer.assets.bytes` from 18,415,616 to 18,546,688 (+2 × 65,536), `renderer.chat-ready.requests` from 140 to 144 and `renderer.chat-ready.chunks` from 134 to 138 (+4 each), and `preload.bytes` from 28,160 to 28,928 (+3 × 256, the bridge methods).

## Considered Options

- A Hive Queen with one Worker per model. Rejected: the comparison would turn into delegation,
  Keep would have to break up a Hive, and Attempts could no longer spawn their own Hives cleanly.
- Group state owned by the renderer, as OpenChamber does. Rejected: an automatic Fusion would
  stop working after a reload, and the CLI and MCP could not see the group.
