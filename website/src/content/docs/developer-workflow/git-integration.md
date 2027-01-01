---
title: "Git integration"
description: "Review the agent's file changes, send corrections, and commit or push from the session's working directory."
order: 3
section: "Using OpenWaggle"
kind: "guide"
---

The agent edits files on disk as it works. The diff panel shows you what changed, so you can review the edits, send corrections, and commit or push when you are happy. Opening the diff does not approve or apply anything. The edits are already in your files.

For a first review:

1. Open the session and press `Cmd+D` on macOS or `Ctrl+D` on Windows and Linux.
2. Check the working-directory label, then select **Working tree** for uncommitted changes.
3. Choose a file and read its diff. Changes made by you or by another session in the same checkout appear here too.
4. Click a changed line, write a correction, and choose **Add comment** to send it to the agent.
5. Review the updated files and test results. Commit when you are satisfied.

Every Git view follows the checkout the session works in. For a session with its own worktree, that is the worktree, not the folder you opened. [Projects and worktrees](/docs/developer-workflow/projects-and-worktrees) explains how to choose.

## See how much changed

The header's Git capsule shows the session's current branch. When the working tree has uncommitted changes, the capsule expands with a green `+N` for added lines, a red `-N` for removed lines, and **Commit**. Both numbers appear whenever any line changed, such as `+1 -0` or `+0 -2`. When no line was added or removed, for example when only a binary file, a file mode, a rename or a submodule changed, the capsule shows the changed file count instead. Click the counts to open or close the diff panel. When the working tree is clean, the capsule shows only the branch, and you can still open the diff panel from the [panel rail](/docs/using-openwaggle/right-panel) or with `Cmd+D` / `Ctrl+D`.

The numbers refresh when you switch projects or sessions, when a commit finishes, shortly after the agent finishes a turn, when the window gets focus back, when another window changes the same checkout, and when you click **Refresh** in the commit dialog. The diff panel's own **Refresh diff** button reloads only the diff, not the header numbers.

Each session in the sidebar has its own Git indicator. It shows commits ahead of and behind the upstream branch, such as `↑2` and `↓1`. Hover over the branch icon for the branch name. The sidebar does not count uncommitted files. Use the diff panel for those.

After the first message, **Changes** in the [Session Summary](/docs/using-openwaggle/session-summary) opens the same diff, next to the branch and the commit, push and pull request actions.

## Open the diff panel

Press `Cmd+D` or `Ctrl+D`, click the change counts in the header, or choose **Changes** on the [panel rail](/docs/using-openwaggle/right-panel). The diff opens in the right panel, in place of any other panel that was showing there, such as the [Session Tree](/docs/using-openwaggle/session-tree) or the browser. Drag its edge to resize it between 360 and 900 pixels. All right panels share that width, and OpenWaggle remembers it between launches.

![A session with the diff panel open on the right, showing a README.md change in the working tree, the changed-file tree, and Commit, Revert all and Stage all](/screenshots/feature-git-workflow.png)

The panel header names the checkout it shows, next to **Changes**. `Worktree · <name>` means the session has its own worktree. **Opened checkout** means it uses the folder you opened. Branch and worktree lists cover the whole repository, because a linked worktree shares its branches with the main checkout. Status, diffs and the buttons that change files follow the session's checkout.

## Choose what to compare

The tabs at the top of the panel pick what you are reviewing:

- **Working tree** shows uncommitted changes in the session's checkout, from `git diff HEAD`, and the files Git does not track yet as new files. Files your `.gitignore` excludes stay out, and an untracked folder lists each file in it. If your Git settings set `status.showUntrackedFiles` to `no`, untracked files stay out of the list, the change counts, **Stage all** and **Revert all**.
- **Branch** shows what this branch changed since it split from a base branch. Use it to review everything a pull request would contain.
- **Turns** shows the changes from one agent turn, when OpenWaggle saved a snapshot for that turn. The menu lists each turn with its counts, such as `Turn 2 (+12 -3)`. A turn that added and removed no line, such as one that changed only a binary file or a file mode, shows its name alone. A turn records a submodule only when the submodule moves to another commit. Edits the agent leaves uncommitted inside a submodule are not part of the turn, and the **Working tree** tab shows that submodule with the **Submodule** note.

Each tab compares two different states:

```mermaid
flowchart LR
  subgraph wt["Working tree"]
    direction LR
    h1["HEAD"] -->|"uncommitted changes"| d1["Tracked files on disk"]
  end
  subgraph br["Branch"]
    direction LR
    mb["Merge base with the base branch"] -->|"commits on this branch"| h2["HEAD"]
  end
  subgraph tu["Turns"]
    direction LR
    t0["Snapshot after the previous turn"] -->|"one agent turn"| t1["Snapshot after this turn"]
  end
```

### Pick the base branch

The **Branch** tab starts on **Automatic**, which finds the repository's default branch and names it once the diff loads, as in `Automatic · origin/main`. OpenWaggle asks the remote, in this order:

1. `origin/HEAD`, which a clone sets up.
2. The remote itself, when `origin/HEAD` is missing locally.
3. A `main` or `master` branch that exists locally, only when the remote names no default at all.

It prefers the remote copy (`origin/main` over a local `main`), because that is what a pull request compares against. When the remote names a default branch, OpenWaggle uses that branch and nothing else, even if a local `main` exists. It ignores `init.defaultBranch`. That setting says how new repositories start, usually from your global Git config, and tells nothing about this repository.

Choose a branch from the menu to compare against it instead. If a branch you chose no longer exists, the menu shows it as `(unavailable)` rather than quietly switching back to **Automatic**. If no base branch exists at all, for example in a new repository with no remote and no `main` or `master`, the panel shows the working-tree diff and says so.

On the default branch itself, the branch and its base are the same commit, so **Branch** shows nothing. Use **Working tree** there.

## Read a diff

Pick a file in the changed-file tree. The tree groups files by folder and shows a status letter for each: `A` for added, `M` for modified, `D` for deleted or `R` for renamed. Next to it are the file's counts, as `+a -d`, showing both sides whenever any line changed. The file's card in the diff shows the same counts. Drag its edge to resize it, or focus the edge and use `ArrowLeft` and `ArrowRight`.

Some files have a note in place of their lines or their counts. The note in the tree, and on the file's card in the diff, says why:

| Note | What it means |
| --- | --- |
| **Too large to show** | The file is larger than about 8 MB, or its lines would pass the roughly 8 million characters the panel shows at once. |
| **Binary** | Git sees no lines in the file, such as an image, and your Git settings set no text conversion (`textconv`) for that kind of file. |
| **Could not be read** | The file went away before Git read it, OpenWaggle has no permission to read it, a Git filter it needs failed (such as Git LFS not being installed), Git could not read the untracked files, or its name is not valid UTF-8. |
| **Nested repository** | The folder is a Git repository of its own, which **Revert all** keeps. |
| **Submodule** | A submodule moved to another commit, or its checkout holds edits. Git writes this as `Subproject commit` lines, which are no lines of a file, so it shows no counts. |
| **Mode 100644 → 100755** | Only the file's mode changed, here to executable. It reads **Mode changed** when Git does not name both modes. |

A file that is **Too large to show** still shows its line counts, the same counts as the panel header. A small change to a large file can show low counts, such as `+1 -1`.

The **Working tree** tab lists up to 1,000 untracked files. Past that, a line under the tree says how many more there are, such as "25 more untracked files not listed". The change count in the panel header and the commit dialog still include them, and **Revert all** still deletes them. If Git cannot list the untracked files at all, the tree shows tracked changes only and says "Untracked files could not be listed".

A file you move or rename without Git shows as a deleted file and a new untracked one, as in the commit dialog. A change to so many files that their list alone would be too large shows "This diff is too large to display" instead of a partial list.

Switch between unified and side-by-side views, and turn on line wrapping for long lines. Added lines are green and removed lines are red, with Git's usual three lines of context around each change. Choose the syntax colors in **Settings > Appearance**.

## Send review comments to the agent

Click a line, or select a range of lines, to open a comment box:

- **Add comment** sends the comment to the agent at once.
- **Start a review** saves the comment without sending it. After the first one, the button reads **Add to review**.

While a review is open, a bar shows how many comments are pending, such as `2 pending comments`:

- **Submit review** opens a confirmation where you can add **Overall instructions**. The send button, such as **Send to agent · 2 pending comments**, sends the whole batch.
- **Discard review** drops the pending comments.

`Cmd+Enter` or `Ctrl+Enter` sends a comment or the review. `Escape` cancels.

![The diff panel during a review, with one pending comment, a comment box open on line 24, and the bar offering Discard review and Submit review](/screenshots/diff-review-comment.png)

## Commit and push from the diff panel

The main button at the bottom of the panel changes with the state of your checkout, its upstream branch and its remote. It can read **Commit**, **Commit & push**, **Commit, push & PR** (**MR** on GitLab), **Push**, **Push & create PR**, **Create PR**, **View PR**, **Pull**, **Publish repository**, or **Sync ref**.

- An action that includes a commit asks for a commit message first. You write it. This panel does not generate one.
- An action that creates a feature branch proposes a branch name before pushing. Check it before you continue.
- If the target is the repository's default branch, OpenWaggle asks you to confirm before it commits or pushes.
- Each step reports its progress, such as committing, pushing and creating the request.

The **Commit or push** action in the Session Summary is separate from its **Create PR** action, so committing there never opens a request. See [Pull and merge requests](/docs/developer-workflow/pull-requests) for creating and merging requests.

### Stage or revert everything

From the **Working tree** tab, the bottom bar also has:

- **Stage all**, which stages every modified, added, deleted and untracked path in the repository.
- **Revert all**, which puts tracked and staged files back to `HEAD` and deletes untracked files. It cannot be undone, so OpenWaggle asks first:

  > This resets all tracked and staged changes to HEAD and permanently deletes untracked files and folders. Ignored files and nested Git repositories are kept. If a file, folder or nested repository that Git does not track is in the way of a tracked file Revert all has to restore, nothing is changed. This cannot be undone.

  Ignored files and nested Git repositories, including submodules, survive a revert. If a file or folder that Git does not track is in the way of a tracked file, the revert changes nothing and names it. Move or delete it, then click **Revert all** again.

## Commit with the commit dialog

When the working tree has uncommitted changes, click **Commit** in the header's Git capsule, labeled **Open commit dialog** when you hover it.

1. Review the changed files with their status and line counts.
2. Tick the files to include. OpenWaggle stages only those.
3. Type your commit message.
4. Tick **Amend last commit** only if you want to replace the previous commit instead of adding a new one.
5. Click **Refresh** if files changed while the dialog was open. This also refreshes the header's change numbers.

![The Commit changes dialog with one file selected, a commit message typed in, Amend last commit unticked, and Cancel and Commit](/screenshots/commit-dialog.png)

When the commit succeeds, a message confirms it and the change numbers refresh. For a session with its own worktree, the commit goes into the worktree and leaves the folder you opened alone.

Errors appear in the dialog, for example "No changes are available to commit." or "A merge is in progress. Resolve it before committing."

## Publish a local repository

A project with no remote for a host you signed in to can be published to it. Open the three-dot menu on the project's row in the sidebar and choose **Publish to GitHub…**, **Publish to GitLab…**, **Publish to TanStack Source…** or, when more than one host fits, **Publish repository…**. In the diff panel, the **Publish repository** button does the same when the checkout has no remote. In a session with its own worktree, the diff panel publishes that worktree's branch, and the remote it adds goes into the repository's shared Git config, so the folder you opened gets it too.

The dialog asks for:

- The host, when you have more than one.
- The owner: your own account, or an organization or group you belong to.
- The name, which starts as the folder's name.
- The visibility, **Private** unless you choose **Public**.
- An optional description.

The dialog shows the remote it will add and the branch it will push. The remote is `origin` when the repository has none. Otherwise it is named after the host, such as `github`, `gitlab` or `source`.

Click **Publish repository** and OpenWaggle asks you to confirm in a system dialog that names the host, the owner it resolved for your account, the repository, the visibility, the remote and the branch. Only then does it create the repository, add the remote and push the current branch to that remote, whatever the branch's own push settings say. If the branch has no upstream yet, the new remote becomes its upstream. If it already tracks another remote, that upstream stays as it is, and the confirmation says so. The agent cannot do this on its own.

OpenWaggle refuses in the dialog, and changes nothing in your repository, when:

- The folder is not a Git repository, has no commit yet, or has a detached `HEAD`.
- The repository already has a remote for that host.
- The name is taken, or your account cannot create repositories under that owner.

If the host creates the repository but adding the remote or the push fails, the dialog says so. It links to the new repository, says whether the remote was added, shows Git's error and gives the Git command that finishes the step, so you can run it yourself. If the host does not answer, the dialog says the repository may exist and asks you to check before you try again. GitLab may create an `internal` project where you asked for private, and the dialog reports what the host applied. OpenWaggle creates the repository with the host account saved in **Settings > Connections > Source control**. For GitHub and GitLab, Git pushes the branch with your own Git sign-in (a credential helper or an SSH key), not the token saved in Settings. For TanStack Source, Git pushes with the token saved in Settings or your `src` sign-in, else with your own Git sign-in. If the push fails, the repository stays on the host with nothing pushed, and the dialog shows the `git push` command to run once Git can sign in. GitHub, GitLab and TanStack Source all support publishing.

## Push a session branch

A worktree session's branch (named from your opening message under **Settings > Worktrees > Branch naming**, such as `ow/fix-sidebar-overlap`, or a custom branch you enter) does not track its base branch. Its first push publishes it under its own name on your remote and sets that as its upstream. [Data locations](/docs/reference/data-locations#managed-worktrees) lists where worktree folders live. This works when `push.default` is unset or set to `simple`, `current` or `upstream`.

Worktrees made by OpenWaggle 1.0.0-beta.25 and earlier track their base branch, such as `origin/main`. With `push.default` unset or `simple`, **Push** publishes them under their own name too and moves the upstream there, where a plain `git push` would fail. With `push.default=upstream`, the push goes to the tracked base branch, so OpenWaggle asks you to confirm first, as it does for any push to the default branch.

If OpenWaggle cannot tell where a push would go, for example with `push.default=matching`, Git status and **Commit** still work, and **Push** explains why it cannot run.

## Choose the run target

The right end of the row above the message box shows the run target, the branch the session runs on. For a session in your current checkout it is the checked-out branch. For a new worktree it is the base branch you picked, and then the worktree's own branch once it exists.

Before the first message, click the branch to open the picker. Type in **Search branches** to filter local and remote branches. Selecting a branch checks it out in your current checkout, or, for a new worktree, picks the worktree's base without checking anything out.

After the session starts, that control is read-only. Use the branch row in **Session Summary > Workspace** to check out another branch, create one from a name you type, or choose **Copy branch name**.

To rename or delete a branch, or set its upstream, use the [built-in terminal](/docs/developer-workflow/built-in-terminal) or ask the agent to run the Git command. The branch picker does not do these.

## When Git takes too long

OpenWaggle stops a Git command that runs too long, so a hook or a prompt that never returns cannot hold the repository for every other session. Each limit counts one Git command, with the hooks it runs.

| Git work | Limit |
| --- | --- |
| Commit, also inside **Commit & push** | 15 minutes |
| Checkout, new branch, **Stage all**, **Revert all**, worktree create and remove | 5 minutes |
| Status, diffs and branch lists | 2 minutes |
| Push and pull | 2 minutes |
| Remote status | 1 minute |

When a limit passes, OpenWaggle stops Git, the hooks it is running and their children, and the action fails within a few seconds with `Git did not finish within 15 minutes`, or 5 minutes for the other changes. Git may have made the commit before it was stopped, for example while a `post-commit` hook ran, so check the last commit before you try again. A process that a hook started in the background and left behind keeps running, and OpenWaggle does not wait for it. A commit whose hook leaves one behind still finishes about a second after Git does. The usual cause is a hook waiting for input, a credential or GPG prompt with nobody to answer it, or a Git LFS filter. Run the same command in the [built-in terminal](/docs/developer-workflow/built-in-terminal) to see what it waits for. A hook that needs longer than 15 minutes has to run outside OpenWaggle.

When the Session Host stops, for example after `openwaggle host stop`, a running Git command gets 30 seconds to finish. After that OpenWaggle stops it, and the action says the Session Host was stopping.

## Run other Git commands

Press `Cmd+J` or `Ctrl+J` to open the terminal. New terminals start in the session's working directory, so your commands act on the same checkout as the agent and the diff panel. Use it for Git operations the panel does not cover, or to run tests and builds yourself. A terminal you opened before a worktree existed stays in your original checkout. [Built-in terminal](/docs/developer-workflow/built-in-terminal) explains how to move it.
