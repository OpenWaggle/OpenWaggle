---
title: "Hives and sessions"
description: "Split a task across worker sessions, follow them in the Hive panel, and review what they send back."
order: 1
section: "Multiple agents"
kind: "guide"
---

A Hive lets one agent hand parts of a task to other agents and collect their results. Each of those agents works in its own session, called a worker, so one can trace a bug while another reviews the tests. Use a Hive when a task splits into parts that do not depend on each other. For most tasks a normal conversation is enough.

The session you start the Hive from is the **Queen**. The sessions it creates are its workers, and a worker can create workers of its own. Each worker reports to the session that created it, so a Hive is a tree:

```mermaid
%% alt: A Queen session spawns workers, a worker can spawn its own, and each sends its result to the session that spawned it
flowchart TD
  Q["Queen session"] -->|spawns| W1["Worker"]
  Q -->|spawns| W2["Worker"]
  W2 -->|spawns| W3["Worker"]
  W1 -.->|sends its result| Q
  W3 -.->|sends its result| W2
```

The session's header shows **Queen** or **Worker** under its title, followed by the agent definition's name when it has one. While workers below the session are running, the line adds how many, such as **3 Workers running**. Click it to open the Hive panel with only those workers listed. See [Show only running workers](#show-only-running-workers).

A worker is a full session. It has its own transcript, model and queue of messages, and it is saved like any other session. It keeps running when you switch to another session, and it can keep going after the Queen's own turn ends. Being the Queen gives a session no extra permissions over other sessions.

If you want two agents to take turns in the same conversation, or one message sent to several models to compare, use [Waggle](/docs/using-openwaggle/waggle-mode) instead.

## Start a Hive

Ask the agent in a normal session to split a concrete job. Say what each worker should do, what it must not do, and which files it needs:

```text
Create two workers to investigate this repository's login flow.
Have one trace the implementation and one review the tests for missing cases.
Do not edit files or commit anything.
Give each worker the relevant paths.
Review their findings here and identify which claims are supported by code or tests.
```

Your session becomes the Queen. The agent creates the workers and gives each one its task. A worker starts with only what the agent tells it and cannot see the Queen's conversation, so a good request names the files and the goal.

The workers send their results back to the Queen's agent. It reviews them and gives you one answer in your original session. You can keep talking to the Queen while the workers run.

Each worker makes its own calls to your model provider, and each call is billed or counts against your plan. Telling a worker "do not edit" is an instruction, not a lock. Check the session's [approval settings](/docs/configuration/approvals-permissions) before you hand out work that matters.

## Watch workers in the Hive panel

The **Hive** panel lists every session in the Hive, from the Queen down. Open it from the chess queen icon on the panel rail, or select the **Hive** row in the [Session Summary](/docs/using-openwaggle/session-summary). It works from any session in a Hive, and the header counts the workers in it.

![The Hive panel beside a Queen session, listing its workers as a tree with each one's workspace and state](/screenshots/hive-sessions.png)

The panel is a table with three columns. **Session** is the title, **Workspace** is the checkout or worktree the session runs in, or **Chat folder** in a chat, and **State** says where its work stands. Each worker sits under the session that created it, and a parent shows how many workers it has.

- Click a row to open that session. The panel stays open, so you can move around the Hive. While a worker is open, its Queen's row in the sidebar keeps a second highlight.
- Collapse a parent with its arrow. A collapsed parent still shows how many of its workers need you and, in a muted color, how many wait for an agent. The panel remembers what you collapsed.
- Archived workers are hidden and counted on their parent. Turn on **Show archived** to see them.
- With the keyboard, the arrow keys move through the tree and open or close a parent, and Enter opens a session.

A Queen or a worker can pop out into its own small window from the **...** menu of its row in the panel. The row's **State** column then reads **Popped out**. Cleanup does not archive a worker while you watch it in the pop-out. Clicking the running workers in a popped-out Queen's header returns the Queen to the main window with this panel open on her running workers. Clicking a worker's row there opens the worker in the main window and leaves the Queen popped out. See the [session pop-out guide](/docs/using-openwaggle/session-pop-out).

The sidebar lists only top-level sessions, not workers. To keep a worker there, choose **Pin session** from its row's ⋯ menu or right-click menu, which are the same menus as in the sidebar. With **Detailed rows** on, a pinned worker shows its project and **Spawned by** its parent. **Unpin session** sends it back to the panel. Sidebar search still finds workers, and names the session that started each one. The sidebar never counts a worker it doesn't list. See [Find a session](/docs/using-openwaggle/sidebar#find-a-session).

### Show only running workers

Click the running workers in a session's header, such as **2 Workers running**, to see what is running right now. The Hive panel opens with the Queen on top and only the workers below that session that have a run going, each under its parent. A parent that is not running itself stays in the tree, greyed, so you can see where each worker sits.

The filter shows as a chip, such as **Running only · 2**. Once the panel has loaded the whole Hive, the chip's count matches the header; until then it counts the loaded workers and ends with **+**. Opening a session from the filtered list keeps the filter on the session whose header you clicked, so you can move between its running workers. The list keeps up as runs start and end. A worker whose run ends leaves the list, and a worker that starts a run appears. When nothing is running any more, the panel says so and offers **Show all** instead of an empty list.

Click **Show all**, or the **×** on the chip, to go back to the whole Hive. Opening the panel from the panel rail, the Session Summary or the command palette always shows the whole Hive.

### Who acts next

Each row's **State** says who acts next and why. Turn on **By next actor** to group the whole Hive that way. Each deeper row then names its parent as **Spawned by**, with a link to it.

![The Hive panel grouped by next actor, with one stuck worker under Needs you and the rest under Waiting for, Working and Closed](/screenshots/hive-next-actor.png)

| Group | Who acts next | What a row says |
| --- | --- | --- |
| **Needs you** | You | **Waiting for your approval**, **Waiting for your answer**, or **Stuck — no agent will pick it up** |
| **Waiting for ‹parent›** | The agent that created the worker | **Ready for review**, **Run failed, ‹parent› notified**, **Run cut off when the app closed, ‹parent› notified**, **Asked ‹parent› for help**, or **Finished its turn** |
| **Working** | The worker | **Working**, **Revising**, or **Connecting** |
| **Closed** | Nobody | **Accepted** or **Cancelled** |
| **Archived · n** | Nobody | Collapsed until you open it |

**Waiting for ‹parent›** names the parent by its title, for example **Waiting for Prepare the 1.0 release**, with one group for each parent.

**Needs you** holds only what you must unblock: a worker, or the Queen session itself, waiting for your approval or your answer, and a worker that is stuck. A worker is stuck when its last run failed or was interrupted, or it asked its parent for help, and its parent is not running and has nothing queued. No agent will pick it up, so its row says **Stuck — no agent will pick it up**. While the parent is running, the same worker waits for the parent instead.

A stuck worker's row in the Hive panel opens a card under it, in the tree and in **By next actor**, that says what happened and what you can do. You don't have to open the worker:

- A worker that asked for help shows its question, for example "Asked Prepare the 1.0 release for help: Reuse the retry helper or add one?" Type your answer in the box under it and press Enter or choose **Send answer**. The worker gets it as a message from you and goes back to work. Choose **Open ‹parent›** to go to the parent instead.
- A worker whose last run failed, or was cut off when the app closed, says so. Choose **Retry** to send its last message again, or **Open ‹parent›**.

The card goes away when the worker is no longer stuck, for example once you answer or its parent starts a run.

The **Hive** row in the Session Summary counts the open session's direct workers by the same groups.

The labels clear when the situation ends. **Run failed, ‹parent› notified** and **Run cut off when the app closed, ‹parent› notified** clear as soon as a new run starts on the worker, whoever starts it. **Asked ‹parent› for help** clears when the parent sends the worker anything, when you send it a message, or when the worker says it is working again. A report from the parent does not clear it. The failure stays in the worker's transcript and its delegation history, and the parent agent still hears about every change.

Two things reach you outside the panel. **Needs you** shows as an orange dot on the panel rail icon, a count in the Session Summary, and on the Queen's row in the sidebar, where the count beside the queen icon turns orange and counts the workers that need you. With [**Detailed rows**](/docs/using-openwaggle/sidebar#turn-on-detailed-rows) on, the Queen's second line says it in words, such as "1 needs you", and adds a muted count of the workers waiting on it, with its title and no dot, such as "2 waiting for Prepare the 1.0 release".

The other is whether the Hive is still running. While any worker below a session runs, that session's sidebar row shows **Working**, even if the session itself is idle. If the session itself needs your input, failed or was interrupted, the row shows that instead. Its header says how many workers are running, and the panel rail icon shows a green dot. When the last of them finishes while you are away, the row shows **Done** until you open the session. A worker that failed still counts as finished here. It reaches you through **Needs you** or waits for its parent. An orange **Needs you** dot replaces the green one.

## Give workers a role

An [agent definition](/docs/extending/agent-definitions) is a saved role, such as a code reviewer, with its own instructions and defaults. A session that can create workers sees the names and descriptions of the project's enabled definitions, and its agent picks one when it fits a worker's job. You can also ask for one by name: "Use the code-reviewer definition for this worker". A worker without a definition is an ordinary agent.

In the Hive panel, a worker created from a definition shows an agent icon instead of the pickaxe. A line under its title names the definition, the thinking level set for the worker, and the model it runs with, for example `reviewer · High · GLM-5.3-Flash`. It says `No thinking` when thinking is off. Hover over the line for the full model name. A screen reader reads all three with the row. The panel's toolbar counts the sessions per definition, such as `reviewer ×6`, so you can see whether the Queen uses them.

## Talk to a worker

Click a worker in the Hive panel to open it, then type in its composer as in any session. Answer its questions and approval requests there. They are the rows under **Needs you**.

If the worker is busy, your message waits above the message box as a follow-up, and starts as the next run when the current one finishes. To put it into the run that is going now instead, choose **Steer** on the queued message. Steering does not stop the run. Use it only for guidance that belongs in that run. [Conversations and tools](/docs/using-openwaggle/chat-and-tools#send-a-message-while-the-agent-works) covers the queue.

Switching between sessions never stops a run. A worker's Session Summary works as soon as it is created, even before it sends its first message.

To pass a finding along without starting new work, ask a worker to report it to its parent. A report reaches the other session as a note and never steers a run. By default a report from a worker that is still working waits for the parent's next run, and the tool tells the worker when the parent is idle. Pass `wake: true` (or `requestReply: true` when expecting a reply) on an upward report from an active worker to wake an idle parent or Queen right away. A report from a worker whose result the parent already has wakes the parent once that run ends, as [Review and accept results](#review-and-accept-results) describes.

Until the session reads pending FYI reports, the Hive panel shows a collapsed bottom bar (**N pending FYI reports**) while that session is open. Click the bar to read each report, see when it was sent, and open the session that sent it. It shows **Read on next model request** while the session runs and **FYI · read on next run** while it is idle. When the session is idle, click **Wake to read** on that bar to start a wake run right away without typing a message. A report belongs to its sender, so you cannot edit or remove it. The bar disappears once the agent reads the reports.

If a worker's result needs fixing, you can also tell the Queen what to change, and its agent asks the worker for a new revision. The [Hive reference](/docs/reference/hive#send-messages-and-control-runs) lists every message action and the queue rules.

## Review and accept results

When a worker finishes, it submits its result to the agent that created it. That parent agent reviews the result and either asks for a revision or accepts it. A revision request reaches the worker as a follow-up. An idle worker starts on it at once, and a busy one starts after its current run. The [Hive reference](/docs/reference/hive#when-the-parent-asks-for-a-revision) lists what the follow-up carries. OpenWaggle shows where each review stands, but you do not have to approve every result yourself.

The parent does not have to stay busy while its workers run. If it has finished its turn when a result or a request for help arrives, OpenWaggle starts a new run on it, and it picks up from there. A Queen that told you it would report back when its workers are done gets that run and can report back. A run you stopped stays stopped until you send something. The [Hive reference](/docs/reference/hive#when-a-worker-reports-to-an-idle-parent) lists the exact rules.

A worker reads the [notes](/docs/using-openwaggle/memory) its parent reads but cannot save one, so it puts anything worth keeping in its result for the parent to save.

A worker that ends its run with a reply but forgets to submit still has that reply kept as its result. A worker that asked for help keeps waiting for an answer, even if its last reply was text.

A parent can give a worker more work after accepting its result. When the parent agent sends that worker a message or a follow-up, OpenWaggle reopens its delegation as soon as the new run starts. The worker's answer then comes back as a new result, wakes an idle parent the same way, and waits for the parent to accept it again. A plain report from a worker on new work waits until the next run unless the worker passes `wake: true` or `requestReply: true`, so the worker sends its final answer as its result.

The parent can also send more work before it has reviewed a result. The result stays ready for review, and the parent can still accept it. Whatever the new run says when it ends, or the fact that it failed, comes back to the parent and wakes it if it is idle. The worker can also submit a new revision from that run. If the parent accepts the earlier result while the new run is still going, the delegation reopens straight away, and the run's answer comes back as the next result. To have the worker replace its result, the parent asks for a revision instead.

If OpenWaggle closes or crashes while a worker runs, that run is cut off. When you open OpenWaggle again, the worker's parent hears about it, and an idle parent starts a run if the worker was active in the last 2 hours. The worker's run does not start again by itself.

A worker can keep running after its result is in, for example on a Heartbeat that watches a ticket. Those runs do not reopen its delegation, so they have no result to send. When such a run reports news to the worker's parent or Queen, OpenWaggle starts a run on that session once the worker's run ends, if it is idle. A run that reports nothing leaves the parent alone.

The Queen's summary is where your review starts, not where it ends. Before you rely on it, read the worker transcripts, the changed files and the test results. The [Hive reference](/docs/reference/hive#delegation-states) lists every delegation state and how a result moves between them.

## Choose a workspace for workers

By default a worker works in the same checkout as its parent. It reads and changes the same files you and other sessions are using. That is fine for reading and reviewing, and risky for edits.

For edits that should not collide, ask for each worker to get a **new worktree**, and give each one a clear scope. A separate worktree keeps the checkouts apart. It gives the worker no new file or Git permissions. You can also name a specific local checkout. If a worktree is missing, OpenWaggle never swaps in another checkout.

A new worktree can run your project's setup commands before the agent starts. The setup must succeed, or you must choose to continue, before the worker runs. If setup failed or its result is unclear, check **Workspace setup** in the Session Summary instead of sending the task again. [Project actions](/docs/configuration/project-actions) explains how to configure setup.

When workers share a checkout, it is harder to tell who changed what. Workers can record which files they plan to change, and OpenWaggle reports overlaps, but nothing locks a file. Review overlapping edits yourself.

A [chat](/docs/using-openwaggle/chats) has no repository, so its workers always work in the chat's folder, with no project, and get the chat instructions. A request for a new worktree or a local checkout fails and says why. Workers the chat started stay in its folder if you move the chat to a project.

## Limit how many workers run

**Hive controls** on the [**Agents** page](/docs/using-openwaggle/sidebar#open-a-page) has three settings:

- **Agent-created Workers** lets agents create workers in this app, and start new top-level sessions with `launch`.
- **Workers per parent** is how many workers can run at once under one parent. The default is 4.
- **Active Workers** is how many worker runs can go at once across the whole app, in every Hive. Sessions that agents launch, create or fork count as workers too, and so does a run an agent starts in one of your sessions. The default is 16.

Both limits are for agents' work only. However busy your Hives are, you can always reply to a Queen, keep working in your other sessions and start new ones. Neither limit has a fixed maximum, but high values can strain your machine or your provider. A worker run that would go past a limit fails with an error the agent can retry later. It does not wait in a queue. A run OpenWaggle starts for a parent whose workers reported is the exception, as the [Hive reference](/docs/reference/hive#run-limits) describes. Saved sessions do not count toward either limit. A project's `.openwaggle/settings.json` can set its own **Agent-created Workers** and **Workers per parent**, as the [settings reference](/docs/reference/settings#agents) describes.

## Stop workers and clean up

To stop a worker, open it and stop its run, or ask the Queen to stop it. If you stop a run before the agent wrote anything, the transcript gets no empty reply. Whatever it had written stays. The transcript says who stopped the run, such as **Stopped by you** or **Interrupted by the Queen**. The [Hive reference](/docs/reference/hive#send-messages-and-control-runs) lists every case. The Queen can see that you started a worker's run yourself, and its guidance tells it to leave that run alone.

You do not need to archive finished workers yourself. When the parent agent accepts or cancels a worker's result, OpenWaggle archives that worker for the parent, as long as you never interacted with it. OpenWaggle archives a worker that is still busy once it is idle, with no run going, nothing queued, and no question or approval waiting. The archive is recorded as the parent agent's action, and nothing is deleted.

Interacting with a worker keeps it out of this cleanup. That means sending it a message, follow-up or steering, replacing its run, answering one of its questions or approvals, reviewing its result yourself, branching its conversation, or renaming, archiving or restoring it, from the app or the CLI. Reading its transcript does not count. A pinned worker is never archived while it is pinned.

OpenWaggle also leaves a worker alone while it is open in the app, or while it has a terminal, a browser preview or a running project service that archiving would stop. A worker you leave while it runs stops counting as open once its run ends. OpenWaggle checks again on its own whether it can archive a worker it kept, first after 15 seconds and then less often, up to every 5 minutes. So closing the worker is enough. You do not need to start another run. The [Hive reference](/docs/reference/hive#worker-cleanup-timing) has the exact times. Cleanup works the same whether the worker shares a checkout or has its own worktree.

Archived workers stay listed under **Archived · n** in the Hive panel and on the **Archived items** page. To bring one back, choose **Unarchive session** from its menu in the Hive panel, or **Restore** on the **Archived items** page.

Sending new work to a worker that cleanup archived brings it back in the same step. That covers a message, a started run, a follow-up, steering, a replaced run, and reopening or asking for a revision of its result, whether you do it or an agent does. OpenWaggle does not archive a worker you brought back again. One that an agent brought back stays visible until its result is accepted or cancelled again, and then cleanup can archive it once more. A worker that you or an agent archived on purpose stays archived when it gets new work, and the parent agent can bring it back with `unarchive`.

## Archive or delete a whole Hive

In the app, **Archive session** and **Delete session** act on the session and every worker under it. Archiving a Queen archives her whole Hive, and deleting her deletes it. The session leaves the sidebar right away while OpenWaggle finishes in the background. If it cannot be archived or deleted, a message says why and the sidebar shows what was kept.

- **Archive session** archives the session first, then each worker under it, parents before their own workers. Archiving stops any run still going in them. Workers that were already archived stay as they were.
- **Unarchive session**, or **Restore** on the **Archived items** page, brings back the session and the workers its archive took along. A worker archived on its own, by you, an agent or cleanup, stays archived, and so do the workers under it. Archiving and restoring a worker this way counts as interacting with it, so cleanup leaves the workers that came back alone.
- **Delete session** asks first, and says when the session has workers. It archives the whole Hive, which stops every run in it, then deletes the deepest workers first and the session last. If a worker or the session itself cannot be deleted, for example because a session forked or cloned from it still exists, OpenWaggle keeps the session, archived, and tells you why. Workers it already deleted stay deleted.
- Deleting an archived session from the **Archived items** page deletes the archived workers under it too. If the session or one of those workers was restored in the meantime, OpenWaggle deletes none of them.

The `openwaggle hive archive` command and an agent's `hive` tool still archive one session at a time.

## Keep a worker contained

Session capabilities limit what an agent can do through its `hive` tool and the Session Host. They are not an operating system sandbox. A worker that can still run any shell command, as your user, can act with your full authority outside that tool, including by calling the `openwaggle` CLI directly.

For real containment, remove shell and process tools in the worker's [agent definition](/docs/extending/agent-definitions), or run the agent in a separate sandbox, user account or container. [Named CLI profiles](/docs/developer-workflow/hive-cli#restricted-external-agent-profiles) help with attribution and least privilege only when the caller cannot also read your credentials.

Each worker gets its parent's access by default. A spawn or an agent definition can narrow approvals, tools, MCP servers and session capabilities, but never widen them. A worker gets **YOLO** access only when its parent's access already allows **YOLO**.

## Work with sessions in other projects

An agent is not limited to its own repository. A session you started from the app, including a chat, can find and read sessions in any project that has a session or a workspace in OpenWaggle, report to them, send them follow-ups, steer, stop or archive them, and start a new session there, without sharing a Hive. A project you only opened, without sending a message, does not count yet. Start a session there first.

```text
Find the open OpenWaggle session about the release checklist and report this failing check to it.
If there isn't one, launch a session in ~/Projects/OpenWaggle on a new worktree with this report as its objective.
```

To start work in another repository, the agent passes its path and chooses a local checkout or a new worktree. An agent in a chat must always pass the path, because a chat has no project of its own. Without a choice, it uses that project's main checkout. The same capabilities and access limits apply there as in the agent's own project.

An agent also searches past sessions to find what an earlier conversation said, archived ones included, as [Memory](/docs/using-openwaggle/memory#find-what-an-earlier-chat-said) explains.

Workers stay inside their own Hive. A turn started by a worker's follow-up, or by a restricted CLI profile, stays in the session's own project, and a restricted profile cannot steer a turn that reaches other projects. A session started from a named CLI profile stays in its own project unless the profile covers every project. When OpenWaggle refuses a request, the tool says why, such as a missing capability.

## Where agents keep temporary files

Each session has a private scratch folder. OpenWaggle points `TMPDIR`, `TMP` and `TEMP` at it for the agent's shell tools and names it in the agent's instructions, so two agents writing `push.log` at the same time never overwrite or read each other's file. On macOS and Linux only your user account can open it.

OpenWaggle deletes the scratch folder when you archive or delete the session, or when the running turn ends if you archive it mid-turn. Keep anything you need in the workspace instead.

Screenshots and other files an agent wants to show you or another session go to a separate evidence folder, `$OPENWAGGLE_EVIDENCE_DIR`. It survives archiving, so a Queen can still show a finished worker's screenshots. OpenWaggle removes a session's evidence once nothing has been added to it for a week. [Data and file locations](/docs/reference/data-locations#temporary-files) gives the path of both folders on each platform.

## Control a Hive from outside the app

The Session Host is the background process that runs sessions and saves them. The desktop app, the CLI, the MCP server and the agents' `hive` tool all talk to it. So a worker created from the CLI appears in the Hive panel, and changes to queues, runs, requests and results show up in every open window. If a window falls too far behind, or the Session Host restarts, the window reloads the current state before it carries on.

An agent running in OpenWaggle uses its `hive` tool. You, in a terminal, and coding agents in other tools use the `openwaggle hive` command or the `openwaggle_hive` MCP tool. They all work on the same sessions.

### Check on a session from a terminal

Run these from your repository's folder. Replace `SESSION_ID` with an ID from `openwaggle hive list`, or with a session link copied from the app.

To list the project's sessions:

```sh
openwaggle hive list
```

To read a session's summary and state:

```sh
openwaggle hive read SESSION_ID
```

To give it a new task:

```sh
openwaggle hive follow-up SESSION_ID --text "Summarize the remaining work. Do not edit files."
```

`list` and `read` only read. `follow-up` sends work. It starts when the session is idle, or waits behind the current run. Look at the session before you send it anything, because a message can make the agent use tools.

### Coordinate a worker from another tool

An outside agent spawns a worker under the parent's current run, named by its run ID. If that run has ended or another run has taken its place, the spawn fails, so a worker never lands under a parent that has moved on.

To find the parent session:

```sh
openwaggle hive search "release checks" --all
```

To read its current run ID, replace `PARENT_ID` with the parent session's ID from the search:

```sh
openwaggle hive status PARENT_ID
```

To spawn a worker in its own worktree, replace `PARENT_ID` again, and `RUN_ID` with the run ID from `status`. Pass `--workspace share-parent` instead when the worker should use the parent's checkout.

```sh
openwaggle hive spawn PARENT_ID --expected-run RUN_ID --text "Review the release checks and submit findings" --workspace new-worktree
```

Read the worker and delegation IDs from the spawn response. To wait up to a minute for the worker to go idle, replace `WORKER_ID` with its ID:

```sh
openwaggle hive wait WORKER_ID --condition idle --timeout-ms 60000
```

If the wait times out, it exits with 7 and the worker may still be running. Wait again, or follow its events as they happen with `openwaggle hive watch`. Before you accept a result, read what the worker did with `openwaggle hive read WORKER_ID --full --jsonl` and review its submission. To accept one submitted revision, keep the same `PARENT_ID`, replace `DELEGATION_ID` with the delegation ID from the spawn response, and replace `REVISION` with the number of the submission you reviewed:

```sh
openwaggle hive delegation-accept PARENT_ID DELEGATION_ID REVISION
```

The [Hive CLI](/docs/developer-workflow/hive-cli) reference has the exact syntax of every command, the JSON output and the exit codes.

Sessions created by the older MCP task feature keep their parent and worker links after the one-time Session Host upgrade. Those links are for finding your way around. They give no permission to control the sessions, and new workers use the current way of handing out tasks.

## Related pages

- [Pop out a session](/docs/using-openwaggle/session-pop-out) moves a Queen or a worker into its own small window above other apps.
- [Hive actions and states](/docs/reference/hive) lists every action, the queue rules, delegation states and limits.
- [Hive CLI](/docs/developer-workflow/hive-cli) lists every `openwaggle hive` command, its output and its exit codes.
- [Agent definitions](/docs/extending/agent-definitions) explains reusable roles and how they restrict a worker.
- [Troubleshooting and recovery](/docs/configuration/session-recovery) explains the one-time upgrade and what happens after a crash.
