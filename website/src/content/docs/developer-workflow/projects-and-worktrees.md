---
title: "Projects and worktrees"
description: "Choose whether the agent works in your current checkout or a separate Git worktree, follow the worktree's creation, and manage worktrees."
order: 8
section: "Using OpenWaggle"
kind: "guide"
---

A project is a folder you open in OpenWaggle, and a session is a conversation about work in that project. Before a session's first message, you choose where it works: in the folder you opened, or in a separate Git worktree that OpenWaggle creates for it. Use your current checkout for a small change on the branch you already have. Use a worktree when you want the agent's edits kept apart from your own, or several agents working at once without touching each other's files. A [chat](/docs/using-openwaggle/chats) belongs to no project and works in its own folder, so it has no checkout or worktree to choose.

## Choose where a session works

The row above the message box has two controls. The left one picks where the session works: **Current checkout**, **New worktree**, **Previous worktree**, or another ready entry under **Existing worktrees**. The right one picks the branch or shows the branch of the selected worktree. They are separate, so changing between **Current checkout** and **New worktree** never changes the branch you chose.

Both are editable until you send the first message, and read-only after that. To work somewhere else, start another session. An agent or the CLI can still move a session with `handoff`. New sessions start with the default from **Settings > Worktrees**, which is **Current checkout** unless you change it.

A handoff takes the session's uncommitted changes to the other workspace, staged and unstaged edits and new files included. An edit in a file you marked with `git update-index --assume-unchanged` or `--skip-worktree` comes along too, and the file keeps its mark. The same holds for the files of a submodule. Files that an ignore rule matches stay where they are, so a `.env` file or a `node_modules` folder is never copied to another checkout without you asking. If OpenWaggle quits while a handoff is writing the other workspace, the next handoff that opens that workspace first puts it back as it was. A file you changed there in the meantime is kept, and the handoff tells you to commit or discard it first. A handoff downloads nothing from a Git LFS server: a file kept with Git LFS arrives with its content when your repository has it on disk, and as the pointer file your checkout holds when it was never downloaded. Run `git lfs pull` in the other workspace to download it. Your Git hooks do not run for what a handoff writes in a submodule's repository. In the project's own repository they run as for any Git command.

Your checkout and a worktree are two folders on two branches, backed by one repository:

```mermaid
flowchart TD
  repo[("Repository history<br/>commits and branches")]
  checkout["Current checkout<br/>the folder you opened<br/>on your branch"]
  worktree["New worktree<br/>a folder outside your project<br/>on its own branch"]
  repo --- checkout
  repo --- worktree
```

A worktree keeps working files apart. It is not a security sandbox, and it does not limit what commands can reach on your machine.

## Work in your current checkout

Choose **Current checkout** to use the folder you opened. The agent reads and changes the same files you see in your editor and terminal, so review or save unrelated work before you send.

Before the session's first agent run, OpenWaggle tries `git pull --ff-only` from the branch's upstream. A successful pull updates your checkout. If the pull fails, the task starts anyway with the files you have. Later turns do not pull again.

Two sessions in the same checkout share its files and its branch. Separate conversations do not keep their edits apart.

## Give a session its own worktree

A Git worktree is another checkout of the same repository, in its own folder, with its own files and checked-out branch. It shares the repository's history.

1. Start a new session in your project.
2. Choose **New worktree** above the message box, or pick **Previous worktree** or another entry under **Existing worktrees** to continue in a ready worktree you already have. When your opened checkout has uncommitted files, turn on **Carry uncommitted changes** in the workspace menu to copy those changes into the new worktree starting from your current checkout HEAD.
3. For a new worktree, open the branch control next to it to search branches with the keyboard, pick a base branch, toggle **Start from remote**, or type an optional branch name. By default, OpenWaggle selects the repository's default branch with **Start from remote** turned on, following **Start new worktrees from remote by default** in **Settings > Worktrees**. Remote branches that already have a local copy stay hidden until you type a slash such as `origin/`. Pasting a pull request URL or `#123` fetches that pull request as the worktree base without touching your opened checkout, and typing an unused branch name sets the new worktree's branch. Branches already checked out in a linked worktree show a **worktree** badge.
4. If the project has several setup profiles, choose one for this worktree.
5. Send your first message with Enter, or press Cmd+Shift+Enter (Ctrl+Shift+Enter on Windows and Linux) to launch the new session in the background and stay on a fresh draft for your next task. OpenWaggle creates the worktree and its branch, then starts the agent.

Until a base branch is picked, sending stops with:

> Select a base branch before sending in worktree mode.

When **Start from remote** is on, OpenWaggle fetches the base branch from its tracked remote (or `origin`, or the first configured remote) and starts the worktree from that remote tip. If you are offline or the remote branch does not exist, OpenWaggle falls back to the local branch so worktree creation still succeeds. When **Start from remote** is off, OpenWaggle skips the network fetch and starts immediately from the local branch.

When you leave the branch name blank, OpenWaggle names the branch from your opening message while the worktree is created, using **Branch naming** in **Settings > Worktrees** (default `<prefix>/<slug>`, with `ow` as the prefix, or `ow/session-<workspace ID>` when set to **Off (session ID)**). If the title model is unavailable or offline, OpenWaggle falls back to a deterministic slug from your prompt, and appends `-2`, `-3` on branch name collisions. Worktree folders live under your configured **Worktrees folder** (default `~/.openwaggle/worktrees`) with readable names like `<slug>-<short-id>` derived from your prompt or custom branch name. Existing worktrees keep the names and folders they were created with. [Data locations](/docs/reference/data-locations#managed-worktrees) lists where the folders live, and **Session Summary > Workspace** shows a session's real path and branch.

See [Push a session branch](/docs/developer-workflow/git-integration#push-a-session-branch) for where the branch goes when you push it.

## Watch the worktree being created

When the first message creates a worktree, the conversation lists each step as it starts, before the agent runs:

1. **Preparing the session worktree** finds the base branch and the folder to use.
2. **Pulling latest origin/main**, with your resolved remote and base branch in place of `origin/main`, fetches the remote tip when **Start from remote** is on.
3. **Creating worktree <branch> from main**, with the new branch and its base, runs the Git command.
4. **Running project setup** appears only when the project has setup to run.
5. **Starting task** sends your message to the agent.

A finished step gets a check mark, and the running one a spinner. Each step shows its elapsed time, and the checkout step displays live percentage progress while Git writes files. While **Running project setup** is active, the card shows the last four lines of setup output live. Until the first step or the agent reports, the conversation shows **Starting session**.

While Git creates the worktree, the conversation shows a **Creating a worktree** card with **More details**, **Open terminal** (once the worktree path exists), **Work locally** and **Cancel**:

- **Open terminal** opens a terminal directly inside the new worktree.
- **Work locally** stops the setup, switches the session to your current checkout, and sends the same message there once. The agent can then change your existing files.
- **Cancel** stops the launch, cleans up any half-created worktree and branch from that attempt, removes the message from the conversation, and puts its text, attachments, skill and Waggle pair back in the message box.

If creating the worktree fails, the card keeps your message, adds **Retry**, and shows the structured base, branch, folder and error details under **More details**. Fix the problem, then retry.

A first message in **Current checkout** shows a **Starting session** card for the same wait. It shows **Pulling latest changes for** and the branch name when the branch tracks an upstream. It has no **Work locally**, and it disappears once the agent starts.

Once the agent starts, the worktree card shrinks to a **Worktree created** row showing the branch name and elapsed time. You can expand it to view the base branch, branch, folder, and step log. The row stays in the conversation after a reload, as a record of where the session began. Sessions in your current checkout, and worktree launches you cancelled, do not get one.

![A first message sent in New worktree mode, with the Worktree created row expanded to list each step, from fetching origin/main to starting the task](/screenshots/worktree-first-send.png)

Expand **Worktree created** to see what each step did, such as the branch it fetched and the branch it created.

## Run setup in a new worktree

A project can have setup commands, such as installing dependencies, that run in each new worktree after Git creates it. The conversation shows this step as **Running project setup** along with the last four lines of live output. By default, setup must succeed before the agent's first turn. You can also set **When should the agent start?** to **Start immediately in background** in **Settings > Project actions** so the agent starts its first turn right away while setup runs in the worktree.

If setup fails or is waiting for your review, open the **Workspace setup** section at the top of the Project Actions panel, or in Session Summary. Read the output, then choose **Retry setup**, **Check the setup**, or **Continue anyway**. The first message's card then says where setup stands, and **Retry** on the card starts the task. If you chose **Check the setup** and **Turn on this version**, **Retry** runs setup first. If you chose **Keep it off**, it starts without setup. A session in your existing checkout runs setup only when you choose **Run setup** there. Keep development servers as project actions, not setup commands. The Project actions guide explains [how to configure setup](/docs/configuration/project-actions#set-up-new-worktrees).

## Check where work is happening

After the first message, open the **Session Summary** and look at **Workspace**. The diff panel, Git actions and new terminals all use that session's working directory.

A terminal you opened before the worktree existed stays in your original checkout, labeled **Original checkout**. Open a new terminal for the worktree, or choose **Restart in worktree** to stop that shell and start it again in the worktree.

## Recover a missing worktree

If a session's worktree was deleted outside OpenWaggle, OpenWaggle stops you from sending rather than quietly picking another folder. A fresh checkout would not have the session's uncommitted work. The message box shows:

> This session's worktree no longer exists. Recreate it, or switch this session to the current checkout.

Choose one of the two actions on that row:

- **Recreate worktree** makes a new worktree on the session's existing branch, so its commits come back. It cannot bring back uncommitted files that were deleted with the old worktree. The worktree keeps its setup profile, but setup runs again, because the old setup results and their environment values belonged to the deleted folder.
- **Use current checkout** moves the session to the folder you opened.

## Manage worktrees

Open **Settings > Worktrees** to see how much space session worktrees take and to remove them, either by hand or automatically once their sessions have been archived for a while. Archiving a session keeps its worktree. Removing a worktree keeps its branch but deletes the folder, including ignored files. Worktrees live outside your project, in the folder listed under [Data locations](/docs/reference/data-locations#managed-worktrees).

If the project has cleanup commands, they run before the worktree is removed, after the last session using it lets go of it and its project actions have stopped. If cleanup fails, OpenWaggle keeps the worktree and offers **Retry cleanup** or **Delete anyway**. Deleting anyway can leave things such as temporary databases behind.
