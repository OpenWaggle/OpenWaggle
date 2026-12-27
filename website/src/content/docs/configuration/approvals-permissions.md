---
title: "Approvals and permissions"
description: "Choose agent access, review protected actions, and revoke saved approvals."
order: 2
section: "Customize"
kind: "guide"
---

The access mode decides whether the agent asks you before it takes a protected action, such as running a project action, opening the browser preview or calling an MCP tool. **Ask for Approval** shows you each request first, and is the mode to start with while you learn how the agent works. **YOLO (Full Access)** lets those actions run without asking. Neither mode is a read-only mode or an operating-system sandbox, and **Ask for Approval** does not stop for every file edit. A [chat](/docs/using-openwaggle/chats) is not a sandbox either: its agent can read and change your files, run commands and reach the network exactly as in a project.

## Choose an access mode

A new install of OpenWaggle starts with **Ask for Approval** as the default. If you used OpenWaggle before Ask for Approval became the default and never chose a mode, you keep **YOLO (Full Access)**, so updating never changes what the agent may do. Check **Settings > Permissions** after you update.

1. Open **Settings > Permissions**.
2. Set **Default access mode** to **Ask for Approval** or **YOLO (Full Access)**. Every project, chat and session that has not chosen its own mode uses it.
3. To give one repository a different mode, pick it in the project picker. Then, under **Selected project**, choose its mode, or **Use default** to go back to the default.

![Settings > Permissions for the OpenWaggle project, with Default access mode set to Ask for Approval, Selected project on Use default, and no saved approvals](/screenshots/settings-permissions.png)

The project picker only chooses whose permissions you are looking at. It does not move your conversation to that project. A project's mode is saved in its `.openwaggle/settings.json`.

## Change the mode for one session

The agent access menu beside the message box shows the mode the session uses: **YOLO** or **Ask for approval**. Open it to switch this session between **YOLO (Full Access)** and **Ask for Approval**. In a new conversation, your choice applies once you send the first message. A session that has its own mode keeps it, even when you later change the project or app default, so check the menu before you send work.

![The composer's agent access menu open, offering YOLO (Full Access) and Ask for Approval](/screenshots/composer-agent-access-menu.png)

In YOLO mode, actions that go through OpenWaggle's approval checks run without asking. Tool restrictions and the agent's own questions to you still apply.

<a id="respond-to-an-approval-request"></a>

## Answer an approval request

An approval request appears above the message box. Read what the agent wants to do, who is asking and what it would touch before you approve. For a command, think about what it does, not only its name. For an outside tool, check which service or account it will reach.

This is the path a protected action takes before it runs:

```mermaid
flowchart TD
  action["The agent asks for a protected action"] --> mode{"Access mode"}
  mode -- "YOLO (Full Access)" --> run["The action runs"]
  mode -- "Ask for Approval" --> saved{"Saved approval?"}
  saved -- "Yes, it covers this request" --> run
  saved -- "No" --> request["Approval request"]
  request -->|"Allow once"| run
  request -->|"Allow… > Allow for this session"| run
  request -->|"Allow… > Always allow…"| run
  request -->|"Continue without"| skip["The agent continues without it"]
```

You have three ways to answer:

- **Allow once** lets this one request through and saves nothing.
- **Continue without** turns the request down, and the agent carries on without that action. If there is another way you want it done, say so in the conversation.
- **Allow…**, when it appears, opens wider choices. **Allow for this session** allows matching requests for the rest of the session. **Always allow…** names the requester, the target and the project it covers, and saves the approval for later sessions too. In the request below, **Always allow** would cover opening the browser preview in the jotter project.

![An approval request to open the browser preview, with the Allow… menu open on Allow for this session and Always allow for the jotter project](/screenshots/approval-request.png)

Save an approval only when you understand which later requests it will cover. Approving a request does not make its output safe or the change it makes correct.

### Pull request changes

When the agent wants to comment on, edit, close, reopen, open or merge a pull request, re-run its checks, or review it, the request comes from **Pull requests** and says the change in words, such as **Merge OpenWaggle/OpenWaggle #12 at abc1234** or **Comment on OpenWaggle/OpenWaggle #12**. A repository outside github.com keeps its host in the name. On GitLab the request comes from **Merge requests** and names a merge request with `!`, such as **Merge gitlab.com/acme/app !12 at abc1234**, because `#12` would be an issue there. The choices depend on the change:

- A comment, an edit, closing or reopening, re-running checks and opening a pull request offer **Always allow**, for that one kind of change in that one repository. For example, **Always allow comments on pull requests in OpenWaggle/OpenWaggle on this machine** covers comments on every pull request in that repository, and nothing else. OpenWaggle keeps it on your computer, never in the project's `.openwaggle/settings.json`, so a teammate who pulls the project does not get it. **Saved approvals** lists it as **Comments on pull requests in OpenWaggle/OpenWaggle**.
- A merge, and turning auto-merge on or off, offer **Allow for this session** but never **Always allow**. For a merge or turning auto-merge on, the choice reads **Allow for this session, at this commit** and covers only the commit the agent read. When new commits arrive, the agent asks again.
- Approving a pull request and requesting changes offer only **Allow once**.

A run that a watched pull request starts uses the same saved approvals. It still asks before a merge or an approval.

## Revoke a saved approval

1. Open **Settings > Permissions** and pick the project.
2. Find the approval under **Saved approvals**.
3. Click **Revoke**, and check that it disappears without an error.

An approval saved on your computer is marked **This machine** and is listed with every project's approvals, and on its own when no project is open. Revoking stops the approval from being used again. It does not undo edits, take back data already sent, or reverse commands that already ran. If saved approvals fail to load, the empty list does not mean there are none, because the old approvals may still be in effect. Click **Retry loading approvals**.

If OpenWaggle cannot read the approvals saved on your computer, the list still shows the project's approvals and says so below them. None of the computer's approvals applies until OpenWaggle can read them again. OpenWaggle never overwrites that file, `session-host/authorization-grants.json` in the [app data folder](/docs/reference/data-locations#app-data-folder), so fix or delete it yourself.

## Project actions and worktree setup

Saving a [project action](/docs/configuration/project-actions) does not give the agent permission to run it. When the agent asks to start, restart or stop an action, the normal approval checks apply. Listing actions, reading their output and reopening one that is already running start no new process.

Setup and cleanup for new worktrees have their own review on your computer. A setup command you save for yourself is turned on for you. A shared one found in `.openwaggle/actions.json` stays off, even in YOLO mode, until you check it. Click **Check it** to read the command and the folder it runs in, then choose **Turn on this version** or **Keep it off**. If the definition changes, you review it again, and closing the review does not approve it. The review covers the definition, not every script it calls, so look at repository changes too.

When setup fails, the first agent turn in the new worktree waits. **Continue anyway** goes ahead without setup. It does not mean setup worked. When cleanup fails, OpenWaggle keeps the worktree. **Delete anyway** skips cleanup and can leave things behind, such as a temporary database.

## What these settings do not protect

An instruction such as "don't edit files" is advice to the model. Nothing enforces it. Review changes in the diff, work on a separate branch or worktree, and keep backups that fit the task.

The terminal is an ordinary shell. Commands and tools can read anything their process can, including credentials in environment variables. MCP servers also run with your user's access. In **Ask for Approval** mode every MCP tool call asks first. Agent access to the browser has its own switch in **Settings > Browser**.

A [chat](/docs/using-openwaggle/chats) has no project, and it is not a sandbox either. Its folder is where the agent puts its files, not a limit. The agent in a chat can read and change files anywhere your user account can, run commands and reach the network, exactly as it can in a project. The access menu beside the message box shows the chat's mode, and you change it there, as in any session. A new chat starts with your **Default access mode**.

[Web search](/docs/using-openwaggle/web-search) is not a protected action either. In both modes the agent searches and reads web pages without asking. Turn it off in **Settings > Web search**.

See [Security and privacy](/docs/configuration/security-privacy) for how OpenWaggle handles your data, and [MCP connections](/docs/configuration/mcp) for outside tools.
