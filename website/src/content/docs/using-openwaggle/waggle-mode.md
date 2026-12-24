---
title: "Waggle mode"
description: "Let two agents take turns in one conversation, or send one message to several models and compare."
order: 2
section: "Multiple agents"
kind: "guide"
---

Waggle sends one task to more than one model. It has two modes. **Sequential Waggle** has two agents take turns in one conversation, one proposing a change while the other checks it. **Parallel Waggle** sends the same message to several models at once, each in its own session, so you can compare the results, keep one, or fuse them into one.

Use Sequential Waggle when a second opinion on each step is worth paying for. Use Parallel Waggle when you want to see how different models handle the same task. Both spend your provider's allowance on every agent or model you add. If you want agents that split a task and report back, use a [Hive](/docs/using-openwaggle/hives-and-sessions) instead.

```mermaid
%% alt: Sequential Waggle takes turns inside one session, Parallel Waggle runs separate sessions from one message and can fuse them, and a Hive has a Queen delegating to workers
flowchart LR
  subgraph sequential["Sequential Waggle: one session"]
    direction LR
    A1["Agent A turn"] --> B1["Agent B turn"] --> A2["Agent A turn"]
  end
  subgraph parallel["Parallel Waggle: one message, several sessions"]
    direction TB
    M["Your message"] --> T1["Attempt on model 1"]
    M --> T2["Attempt on model 2"]
    T1 --> F["Fusion, optional"]
    T2 --> F
  end
  subgraph hive["Hive: delegated sessions"]
    direction TB
    Q["Queen session"] --> W1["Worker session"]
    Q --> W2["Worker session"]
  end
```

## Pick a mode

Open the model picker in the message box. **Parallel Waggle** and **Sequential Waggle** are at the top, above the models. A row at the top of the message box then shows the mode. Its first button, **Parallel** or **Sequential**, switches between the modes or returns to a **Standard session**. Picking a model also leaves Waggle.

Waggle applies to the message you are writing, not to the messages after it.

Sequential Waggle needs a project, so a [chat](/docs/using-openwaggle/chats) doesn't offer it. It runs in a new or an existing session. Parallel Waggle starts new sessions, so it is only offered in a new session, a new chat included.

## Run a Sequential Waggle

A pair is a saved setup of two agents: a name, a model, a color and instructions for each, plus the turn rule. OpenWaggle comes with three, **Code Review**, **Debate** and **Red Team**.

1. Choose **Sequential Waggle** in the model picker. You can also type `/` and select a pair, or choose **Start Waggle** in the **+** menu. The first pair loads.
2. In that row, pick another pair from the pair picker if you want one. The two agents show as chips, A then B.
3. Click an agent's chip to change its name, its model or its instructions. **Session model** uses the session's model, and a chip leaves it out of its label. Click the turns control at the right end, such as **≤ 8 turns**, to set **Max turns** and **Stop early on agreement**.
4. Write the task and send it.

Changes in that row apply to this message only. To keep them, open the pair picker and choose **Save as pair…**. **New custom pair…** starts a pair from scratch.

A task with a clear end works best:

```text
Review the error handling in src/api/client.ts.
Agent A: identify failure cases and propose changes.
Agent B: check those proposals against the callers and tests.
Do not edit files. Finish with agreed findings and any unresolved disagreements.
```

Agent A answers first, using tools when it needs them. Agent B then reads the conversation, including Agent A's reply, and answers in turn. They keep alternating until the turn limit, until both agents agree, or until you stop them.

**Max turns** is between 2 and 20 and always applies, so a Waggle never runs forever. With **Stop early on agreement** on, each agent gets a `waggle_agree` tool. An agent calls it, with a short reason if it likes, when it agrees and has nothing to add. The Waggle ends early once both agents have called it. An agent's call stops counting as soon as the other agent adds something new, such as a reply that raises a concern or a file change, so the other agent has to confirm again. With the switch off, the Waggle runs every turn.

Each turn starts with its number, the agent's label and its model, in that agent's color. While the Waggle runs, a bar above the message box names both agents and shows the current turn, such as `Turn 3/8`. It disappears when the Waggle finishes, stops or fails.

![A Waggle conversation in its third turn, with Architect and Reviewer turns in their colors and the Waggle bar above the message box](/screenshots/waggle-conversation.png)

Read the result yourself. Two agents agreeing does not prove a change is correct.

### Stop a Sequential Waggle

Choose the **×** at the end of the Waggle bar (**Stop & dismiss Waggle**) to stop it without waiting for the turn limit. Stopping works like stopping any run.

Closing the app window does not stop a Waggle by itself, because the local Session Host runs it. If the process running the turn is interrupted, read the restored conversation before you ask the agents to continue.

### Check files both agents changed

When both agents edit the same file, the Waggle bar can show a warning that names the file and the two agents. Review those changes in the [diff panel](/docs/developer-workflow/git-integration). The edits are already on disk. The warning does not approve or undo them.

## Run a Parallel Waggle

Each model you add becomes an attempt. An attempt is an ordinary session that gets your message and works on it by itself. A Parallel Waggle needs at least 2 attempts.

1. Choose **Parallel Waggle** in the model picker. The row at the top of the message box starts empty.
2. Choose **Add model** and pick a model. A model that is already there gets one more attempt.
3. Click a model's chip to set its thinking level, set how many attempts it runs (1 to 4), or remove it. A chip shows its thinking level only when it is not the default or off. When more models are added than fit in the row, the rest fold into a **+2** chip that lists them with the same settings. The whole Parallel Waggle runs at most 16 attempts.
4. Write the task and send it.

**Start from lineup** fills the row with the models of a saved lineup. Changes you make there apply to this message only. The lineup button is a list icon once the row has models, and the **+** next to the chips is **Add model**. The lineup menu also has **Save as lineup…**, **Update** (when you changed a lineup's models), **Clear models** and **Manage lineups…**.

The control at the right end of the row shows whether OpenWaggle fuses the attempts, **Fuse later** or **Auto-fuse**. Open it to turn **Fuse automatically** on or off for this message and to pick the fusion model. **Change defaults** opens the Waggle Mode page. The **+** button at the end of the row, **Add prompt variant**, compares different wordings of the prompt in the same group. Tabs **A**, **B** and so on then appear above the message, each with its own models. The line beside **Send** says what is missing, such as **Add one more model or attempt**. The **Auto** model cannot be an attempt, and models of a provider your project [restricts](/docs/configuration/per-project-config#providers) are not offered.

After you send, OpenWaggle opens the group's overview. Each attempt starts as its own session, so they run at the same time and each can start its own workers. In the sidebar, the group is one row with its title, the providers of its models and a status, **Needs you**, **Running**, **Done** or **Failed**. Click the arrow to list its sessions, the fusion first, then the attempts.

Where attempts run is **Separate worktrees** or **Shared folder**. The control above the message box, which shows **Current checkout** in a normal session, shows this choice in a Parallel Waggle. Open it to change it for this message. With separate worktrees, each attempt works in its own [worktree](/docs/developer-workflow/projects-and-worktrees) from the same commit, so their changes never collide. That needs a Git project. With a shared folder, every attempt edits the same files, which suits questions and reviews that change nothing. A chat has no folder to share, so its attempts are chats and the choice does not appear.

### Compare the attempts

The overview shows the group's title, the original prompt (with **Expand** when it wraps or has multiple lines), and one card per attempt with a short excerpt of its reply, the lines added and removed, the files it changed, the time and the cost. Click the title to rename the group. When a group compares prompt variants, the overview groups attempts under each variant's prompt caption and gives each section its own **Add model** button. A card has these actions:

- **Open** shows the attempt's session, so you can read it and keep working there.
- **Keep** keeps this attempt. See [Keep one attempt](#keep-one-attempt).
- **Diff** opens its changes in the [diff panel](/docs/developer-workflow/git-integration).
- The detach button turns the attempt into a standalone session and leaves the group. The archive button archives only that attempt.

**Add model** at the top adds one more attempt with the group's message. **Archive** archives the whole group.

A card shows no changes until the attempt's worktree is ready. If an attempt fails before its message is sent, its card can say why. When the attempt's **Workspace setup** is waiting for your check, the card says so, and **Open** takes you to the session where you check it.

Inside an attempt's session, a strip under the header switches between the overview, the fusion and each attempt. It also has **Keep this**.

### Fuse the results

A fusion is a session that reads the finished attempts and combines them into one result. Choose **Fuse results** at the bottom of the overview, tick the attempts to include, pick the model and thinking level under **Fuse with**, and choose **Start fusion**. You need at least 2 finished attempts. The fusion opens as a normal session as soon as it starts, and you keep working in it.

A fusion of code needs separate worktrees and at least one attempt that changed files. It runs your project's setup, makes a new worktree from the commit the attempts started from, and the fusion model builds the merged change there. The attempts' diffs go into the fusion's prompt when they fit in a tenth of the fusion model's context. Otherwise the fusion model reads them with Git. Any other group gets an answers fusion, which writes one answer from the attempts' replies.

Choose **Fuse again** to fuse another selection or with another model. With **Fuse automatically** on, the Session Host starts a fusion once every attempt has finished, even if you closed the window. It needs a fusion model, and **Send** waits until you choose one.

### Keep one attempt

Choose **Keep** on an attempt, or **Keep this** inside its session, and confirm. OpenWaggle archives every other session in the group, and the one you kept is an ordinary session again. You can keep a fusion the same way.

An archived attempt's worktree with no changes is removed at once. One with changes stays on disk, and you can restore it from the archived session. Tick **Also remove other worktrees** before you confirm to remove those too. OpenWaggle first saves each one's changes under a hidden Git ref that goes away when you delete the session.

### Ask other models about a message you already sent

You do not have to start in the Parallel Waggle composer. Hover a message of yours in any session or chat and choose **Ask other models**, next to **Fork from here**. A small window lists the models to ask. It starts with the models of your [default lineup](#choose-a-default-lineup), without the model this session uses. Remove a model, add one with **Add a model…**, or set how many attempts it gets, then choose **Ask other models**.

This session joins the group as an attempt, so you can fuse it or keep it with the others. Each model you ask gets a copy of the session from just before that message and works on the same message in its own worktree, or its own chat. OpenWaggle then opens the group's overview. The attempts count against the same limit of 16 as a Parallel Waggle you start from the message box, this session included.

**Ask other models** is dimmed with the tip **Wait for the current run to finish** while the session is running. It does not appear on a worker, an attempt or a fusion. To add a model to a group, use **Add model** on its overview. A session that is in a group, or that a group kept when you kept or detached it, has no **Ask other models**; fork it instead. On a message with files attached, **Ask other models** is dimmed and its tip says why, because another model cannot be sent the files yet. If OpenWaggle refuses, the window says why and stays open.

### Run a Parallel Waggle from a terminal or an agent

`openwaggle waggle run` starts the same group from a terminal. Name models with `--models`, name a saved lineup with `--lineup`, or name neither to use your default lineup. In a project that sets its own default lineup, that one wins. With `--from-session`, it asks other models about a message you already sent: the session joins the group, and each new model forks the session just before that message and works from the code as that turn left it. The [command line reference](/docs/developer-workflow/command-line#waggle) lists the options. An agent in OpenWaggle uses the `hive` tool's `waggle_run` action, and another agent tool uses the `openwaggle_waggle` [MCP tool](/docs/configuration/mcp-reference#the-openwaggle_waggle-tool). Both return at once. The attempts are ordinary sessions that nothing wakes the agent about, so it reads the group again until it settles.

## Edit pairs and lineups

The **Waggle Mode** page is where you manage what the message box offers. Open it from the [sidebar](/docs/using-openwaggle/sidebar#open-a-page). Changes save as you make them, so there is no save button.

**Sequential Waggle** shows your pairs as cards, with a **New pair** card. Select a card to edit it below: its name and description, both agents, and a **Turns** panel with **Max turns** and **Stop early on agreement**. Built-in pairs are read-only. Choose **Duplicate to edit** to get a copy you can change. **Delete** appears for pairs you made.

![The Waggle Mode page with the Code Review pair duplicated, its two agents, and Turns set to 8 with Stop early on agreement on](/screenshots/waggle-mode-page.png)

**Parallel Waggle** shows your lineups as cards, with a **New lineup** card. A lineup is a named set of models, each with a thinking level and a number of attempts. Choose **Add a model…** to add one. Below the lineups, **Running and fusing** sets the defaults for every Parallel Waggle:

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Where attempts run** | **Separate worktrees**, **Shared folder** | **Separate worktrees** | Where each attempt works. |
| **Fuse automatically** | On, off | Off | Starts a fusion when every attempt has finished. |
| **Fusion model** | A model you turned on | None | The model of an automatic fusion. It shows when **Fuse automatically** is on. |

### Choose a default lineup

Select a lineup and choose **Make default** to use it when a Parallel Waggle starts without naming models. **Ask other models** pre-selects its models, and `openwaggle waggle run` without `--models` or `--lineup` uses it. The message box still starts empty. With no project open, the card shows a **Default** tag, and choosing **Default** again clears it.

With a project open, the button opens a menu with **My default** and **Default for** the project's name. **My default** is for your own lineups, and **Default for** the project's name is only for a lineup saved in that project, because the project's choice saves to the project's `waggle.json`, where your team shares it. Inside that project it wins over yours, so the cards tag it **Project default**, and your own choice **Your default (project wins)**. Clear either one from the same menu.

Deleting a lineup clears a default that names it. If a default names a lineup that is not saved any more, because someone edited the file or deleted the lineup elsewhere, OpenWaggle skips it and uses the next default, and the page shows a short line with **Clear**. So a stale project default never hides yours.

## Share pairs and lineups with your team

The **Waggle Mode** page saves your pairs, lineups and **Running and fusing** defaults as JSON, in one `waggle.json` file for each scope. With a project open, the page saves to `.openwaggle/waggle.json` in the project, so you can commit it for your team. Without a project, it saves to `~/.openwaggle/waggle.json`. The file calls a pair a preset. A `sequential` section holds the pairs, and a `parallel` section holds the lineups and the defaults.

OpenWaggle reads four files:

1. `~/.pi/agent/waggle.json`
2. `~/.openwaggle/waggle.json`
3. `<project>/.pi/waggle.json`
4. `<project>/.openwaggle/waggle.json`

For the same `id`, the project files beat your user files. Inside one scope, the pair or lineup you saved last wins, whichever of the `.openwaggle` file and the `.pi` file next to it holds it, and a tie goes to the `.openwaggle` file. The pair cards on the **Waggle Mode** page, the pair picker and the `/` menu combine the built-in presets with all four files. The `pi` command's `/waggle` writes only the `sequential` section of the `.pi` files, and OpenWaggle only writes `.openwaggle` files. Each side keeps the keys it does not use.

Pairs are shared both ways. `/waggle` in `pi` reads the `sequential` section of both `waggle.json` files of a scope, `.pi` and `.openwaggle`, and for the same `id` the pair you saved last wins, whichever file holds it, with a tie going to its own `.pi` file. So a pair you save or edit in OpenWaggle shows up in `/waggle`, and one you save or edit in `pi` shows up in OpenWaggle, even when the pair first lived in the other side's file. `pi` never writes an `.openwaggle` file, so deleting or hiding there only reaches what `.pi` holds: `/waggle` in `pi` tells you when a pair or built-in preset still shows because OpenWaggle's file holds it. Lineups are OpenWaggle's alone.

Sharing both ways needs `@openwaggle/pi-waggle` 0.3 or later. Version 0.2.x does not read `.openwaggle/waggle.json`, so a pair you save in OpenWaggle does not show in its `/waggle`. It also keeps saving pairs to `waggle-presets.json`. Once 0.3 has migrated a folder, by copying that file into `.pi/waggle.json` the first time it saves there, OpenWaggle and 0.3 read only the `sequential` section, and what 0.2.x saves to `waggle-presets.json` afterwards is ignored.

An earlier beta saved lineups and the **Running and fusing** defaults to `parallel-waggle.json` in the same `.pi` folders. OpenWaggle still reads it, below every `waggle.json`, and never writes it. Earlier versions saved pairs to `waggle-presets.json` in those folders. OpenWaggle and `pi` still read it, and never write it, but only while the `.pi/waggle.json` in the same folder has no `sequential` section. The first time `/waggle` in `pi` saves, deletes, hides or restores a pair in that folder, it copies the pairs and hidden built-in presets from `waggle-presets.json` into a new `sequential` section, and from then on only that section counts. So **Delete** and **Restore** in `pi` work on pairs that only the old file held, and `waggle-presets.json` stays as it was. The page never writes those files. **Delete** on a pair or lineup that a `.pi` or `waggle-presets.json` file of the same scope holds records its `id` and `updatedAt` in `sequential.removed` or `parallel.removedLineups` in the `.openwaggle/waggle.json` of that scope, and OpenWaggle stops listing that pair or lineup. If you later create another pair or lineup with the same `id` in `pi` or in the `.pi` file, it has a different `updatedAt`, so it shows. **Delete** acts where the item lives: one that only your user files hold is hidden for you everywhere, through `~/.openwaggle/waggle.json`, and one that the project's files hold is hidden in that project only. Saving the pair or lineup again shows it, because a file never hides its own entries. `/waggle` in `pi` reads the pair records the same way, so a pair you delete in OpenWaggle disappears there too, unless you saved a newer version of it in `pi` since.

The **Running and fusing** defaults are always yours. They come from `~/.openwaggle/waggle.json`, then `~/.pi/agent/waggle.json`, and a project file never sets them.

```json
{
  "$schema": "https://openwaggle.ai/schemas/waggle.schema.json",
  "sequential": {
    "presets": [
      {
        "id": "api-review",
        "name": "API review",
        "description": "One agent proposes changes, the other checks them against callers and tests.",
        "config": {
          "mode": "sequential",
          "agents": [
            {
              "label": "Proposer",
              "model": "$inherit",
              "roleDescription": "Identify failure cases and propose concrete changes.",
              "color": "blue"
            },
            {
              "label": "Checker",
              "model": "anthropic/claude-sonnet-4-5",
              "roleDescription": "Check each proposal against the callers and tests. Reject what they do not support.",
              "color": "amber"
            }
          ],
          "stop": {
            "stopEarlyOnAgreement": true,
            "maxTurns": 8
          }
        },
        "isBuiltIn": false,
        "createdAt": 1767225600000,
        "updatedAt": 1767225600000
      }
    ],
    "hiddenBuiltInPresetIds": [
      "debate"
    ]
  },
  "parallel": {
    "lineups": [
      {
        "id": "api-sweep",
        "name": "API sweep",
        "models": [
          {
            "model": "anthropic/claude-sonnet-4-5",
            "thinkingLevel": "high",
            "attempts": 2
          },
          {
            "model": "openai/gpt-5.4",
            "thinkingLevel": "medium",
            "attempts": 1
          }
        ],
        "createdAt": 1767225600000,
        "updatedAt": 1767225600000
      }
    ],
    "defaults": {
      "workspace": "separate-worktrees",
      "autoFuse": false,
      "fusionModel": null,
      "fusionThinkingLevel": "high"
    }
  }
}
```

- `sequential.presets` holds the pairs. `config.agents` holds Agent A and Agent B, in turn order. `model` is `$inherit` for the session's model, or a `provider/model` id. `color` is `blue`, `amber`, `emerald` or `violet`.
- `stop.stopEarlyOnAgreement` is `true` to end the Waggle once both agents agree, or `false` to run every turn. `stop.maxTurns` is the turn limit, from 2 to 20. A file saved by an older version, with `stop.primary` (`consensus` or `user-stop`) and `stop.maxTurnsSafety`, still loads as `true` or `false` and a turn limit between 2 and 20.
- `mode` is always `sequential`.
- `isBuiltIn`, `createdAt` and `updatedAt` are required. Use `false` for `isBuiltIn`. `createdAt` and `updatedAt` are times in milliseconds since 1970, and OpenWaggle sets `updatedAt` each time it saves the preset.
- `sequential.hiddenBuiltInPresetIds` hides built-in presets by id: `code-review`, `debate` or `red-team`.
- `sequential.removed` and `parallel.removedLineups` list what **Delete** hid from the `.pi`, `waggle-presets.json` and `parallel-waggle.json` files of the same scope, each as `{ "id": …, "fingerprint": … }`, where `fingerprint` is the `updatedAt` the item had. It stays hidden only while it keeps that `updatedAt`. OpenWaggle writes them, `pi` reads `sequential.removed`, and you rarely edit them.
- `parallel.lineups` holds the lineups. Each has an `id`, a `name`, its `models` and the same two timestamps. A model has a `provider/model` id, a `thinkingLevel` and `attempts`, from 1 to 4. A lineup has at most 16 attempts in all.
- `parallel.defaults` holds the **Running and fusing** settings: `workspace` (`separate-worktrees` or `shared-folder`), `autoFuse`, `fusionModel` (`null` until you choose one) and `fusionThinkingLevel`.

The **Waggle Mode** page skips a pair or lineup that does not match this format, without an error. A pair it skipped is removed from the file the next time the page saves or deletes a pair in that file, because it writes back only the pairs it could read. It keeps a lineup it could not read. A JSON syntax error hides everything in that file, and saving to that file fails until you fix it. After you edit a file by hand, check the cards on the **Waggle Mode** page.

The format has a JSON Schema, [`waggle.schema.json`](https://openwaggle.ai/schemas/waggle.schema.json). The page keeps a `"$schema"` key when it saves, so name the schema at the top of the file, as the example does. [Per-project configuration](/docs/configuration/per-project-config#json-schemas-for-editors) shows how to get completion in your editor.

## Hand a task to Waggle from an agent

A normal agent can call `waggle_invoke` to hand a task to a Sequential Waggle pair. The agent's own turn finishes first. Then the Waggle continues in the same session, with the preset and a handoff prompt that holds everything the agents need. A Waggle cannot start another Waggle.

Sequential Waggle uses the same Pi runtime, tools, provider settings and session history as a normal session. A Pi extension takes care of the turns. OpenWaggle shows which agent wrote each reply and keeps its own coordination prompts out of the visible transcript. Branching and stopping work as in any session.
