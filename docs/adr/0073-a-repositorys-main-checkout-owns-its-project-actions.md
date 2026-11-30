---
status: proposed
---

# A repository's main checkout owns its Project Actions

A Git repository's main checkout and every worktree of it are one project for Project actions, Workspace setup and Workspace cleanup. That project's definitions are the ones Settings shows: its private definitions, stored under the main checkout's path, and the shared ones in the main checkout's `.openwaggle/actions.json`, uncommitted changes included. Every workspace of the project lists those actions and is offered that setup and cleanup. A worktree's own copy of `.openwaggle/actions.json` is never read. A subfolder opened as its own project, and a folder outside Git, are each their own project. A Project task reference still runs its script as it is in the session's workspace, so a branch's `package.json` changes take effect, and a script the branch removed makes the action unavailable.

This replaces ADR 0035's reading, in which a workspace that already exists reads the shared file from its own checkout while private definitions and reviews are keyed to the opened folder. Under that reading the project's configuration depended on which copy was read. A setup saved and shared from Settings but not yet committed never reached an existing worktree, the panel inside a worktree could disagree with Settings, and an empty Preparation snapshot looked the same as a configured one. The maintainer reported this in November 2026 as "setup from another repository" showing in OpenWaggle: the box in Session Summary was this worktree's own empty snapshot, which named no command.

Nothing above is implemented yet. `action-catalog.ts` and `host-workspace-preparation-service.ts` still read the shared file from the workspace once it exists, so this record stays `proposed` until the change that implements it lands.

## Considered Options

- **Each workspace reads its own checkout (ADR 0035).** It lets a branch carry and try a changed setup or action list. It was rejected because a project then has as many configurations as it has worktrees, and none of them has to match what Settings shows. A branch that changes the shared file still reaches every new worktree once it is merged.
- **The main checkout's copy, with a warning when the worktree's copy differs.** It covers the rare branch that edits the shared file, at the cost of a second state and a choice in the panel on every such branch.
- **The whole repository, subfolders included, as one project.** It was rejected because a monorepo package opened on its own, for example with a dev server on its own port, has setup and actions that do not belong at the repository root.

## Consequences

- Private definitions stored under a hand-made worktree's or nested folder's path that is not its own project need a migration to the main checkout's entry, or are dropped with a recovery copy.
- Existing worktrees keep their Preparation snapshot (ADR 0035). One whose snapshot holds no setup says so and offers to adopt the project's setup; setup never starts in an existing workspace without the user choosing it.
