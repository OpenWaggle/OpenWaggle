---
status: accepted
---

# OpenWaggle locks Session worktrees, and agents remove only Safe to remove ones

Date: 2026-12-23

Amends: [ADR 0060](0060-automatic-worktree-removal-counts-from-archive.md), which assumed only Settings and Automatic worktree removal delete a Session worktree.

On 23 December 2026 a Session asked to free disk space listed the managed worktrees, took every one whose checked-out branch had a merged pull request for finished work, and ran `git worktree remove` on them. One was a Queen's worktree: the Queen had checked out an old PR branch in it. Every Run of the Queen then failed with "This session's worktree no longer exists", and a folder put back at the path failed the preparation check ("no longer matches its saved preparation"). Settings > Worktrees would have refused that removal, because an open Session used the worktree, but an agent had no way to ask it, and plain Git sees no difference between a worktree in use and an abandoned one. The decisions below were made with the maintainer.

## Decisions

- **OpenWaggle locks every Session worktree in Git.** `git worktree lock --reason "OpenWaggle: a Session uses this worktree. …"` goes on when OpenWaggle creates the worktree, so `git worktree remove` (even with one `--force`) and `git worktree prune` refuse it and print the reason, which names Settings > Worktrees and the hive tool's `worktree_remove`. It protects against any agent, script or terminal, in every project, without a guardrail that reads command text. `remove -f -f` and `rm -rf` still get past it; nothing in Git stops those.
- **Only OpenWaggle's own removal takes the lock off.** The removal path every caller shares (Settings, Archive & remove, Automatic worktree removal, Session deletion, Parallel Waggle, a refused handoff's undo) checks what it checks today, then unlocks, removes, and puts the lock back when Git refuses. A lock is OpenWaggle's only when its reason starts with `OpenWaggle:`. A lock with any other reason is a person's and keeps its meaning everywhere: Settings still lists it as "Locked by Git" under Needs a decision, Automatic removal still keeps it, and OpenWaggle never takes it off. OpenWaggle's lock is not shown as a lock, so Safe to remove and Automatic removal work as before.
- **A worktree deleted behind Git's back can be made again.** Git keeps a locked registration whose folder is gone, and `git worktree add` refuses that path ("a missing but locked worktree"). Before the `prune` that starts every worktree creation, OpenWaggle takes its own lock off each registration of the repository whose folder is missing, so `prune` clears them as it did before the lock. A person's lock stays.
- **Existing worktrees get the lock twice over.** A Run locks its worktree when it has no lock. Once after the Session Host starts, in the background and only while clients are quiet, a pass locks the worktree of every open Session, so an idle Queen is protected without waiting for its next Run. Archived Sessions' worktrees are left unlocked until a Run starts there again: they are Safe to remove or Needs a decision anyway.
- **Agents get the safe path as hive actions**, on the tool, `openwaggle hive` and `openwaggle_hive` alike (ADR 0053):
  - `worktrees_list` lists one project's worktrees as Settings > Worktrees groups them, with the Sessions using each one. It needs `sessions:discover` on the project, as `list` does, which already shows every Session of the project.
  - `worktree_remove` removes a worktree only when, read again at the time of the call, it is **Safe to remove**, and never with force. In use and Needs a decision stay with the person, in Settings. It asks no approval, like `archive` and `handoff`. It needs `sessions:organize` on the worktree's project; a new `worktrees:remove` capability was rejected, since root Sessions would hold it by default and it would have changed nothing on 23 December.
  - `worktree_recreate` rebuilds a Session's worktree whose folder is gone, at its recorded path and on its own branch, as the composer's Recreate worktree does. It needs `sessions:organize` on the Session, like `handoff`. When anything is at the path, including a worktree that is not the folder OpenWaggle prepared, it refuses and changes nothing: only the person knows whether that folder may be deleted or taken as the prepared one. `handoff` to a new worktree remains the agent's way out.

## Considered options

- **Repository guardrails only** (block `git worktree remove` under `~/.openwaggle/worktrees` in agent commands): they read command text, protect only Sessions of this repository, and an agent gets past them with another spelling.
- **Agents remove anything Settings may remove, with an approval prompt**: a cleanup of forty worktrees would ask forty times, and Needs a decision is a decision for the person.
- **`worktree_recreate` takes over a clean worktree on the Session's branch, or deletes what is at the path**: either overrides the preparation check on purpose, or deletes files the agent did not make.
