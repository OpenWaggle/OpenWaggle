# Chats and web search: user docs draft

Status snapshot: 2026-12-04. Nothing here is implemented. [ADR 0075](../adr/0075-a-chat-is-a-session-with-no-project-and-no-sandbox.md) and [ADR 0076](../adr/0076-web-search-is-an-owned-fork-of-pi-web-access-on-by-default.md) record the decisions.

The maintainer accepted chats without a sandbox, and web search on by default, on one condition: the docs say plainly what each one reaches and people can find it. This note holds that text so it ships with the features and is not written from memory afterwards. It stays out of `website/src/content/docs/` until the code exists, because those pages describe the app as it is.

When the features land, move each draft to the page named in its heading, check every bold label against `src/renderer`, and delete this file. Two values are not decided and are marked `TBD`: the shortcut for **New chat**, and where **Chat instructions** sits in Settings.

## New guide: `using-openwaggle/chats.md`

```md
---
title: "Chats"
description: "Talk to an agent without choosing a project folder, and move the conversation into a project later."
section: "Using OpenWaggle"
kind: "guide"
---

A chat is a session with no project. Use one to ask a question, work on a file, or plan something that has no repository yet. The agent has the same tools and the same access as it has in a project.

## Start a chat

1. Choose **New chat** at the top of the sidebar, or press TBD.
2. Type your message and send it.

OpenWaggle creates a folder for the chat under `~/.openwaggle/chats/`, and the agent works there. The sidebar lists chats under **Chats**, above **Projects**. If you have no project open, OpenWaggle starts on a new chat.

## Know what a chat can reach

A chat is not a sandbox. The agent can read and change files anywhere your user account can, and it can run programs, as it can in a project. The chat's folder is where the agent puts the files it makes. It is not a limit.

The [access mode](/docs/configuration/approvals-permissions) works as it does in a project. With **YOLO**, the default, the agent acts without asking. **Ask for Approval** asks before MCP tools, project actions and the browser preview. It does not ask before file edits or shell commands.

OpenWaggle tells the agent to ask you before it deletes or overwrites anything outside the chat's folder. That is an instruction to the model, and nothing enforces it. Keep a backup of anything you cannot lose.

## Work with files

Attach a file as you do in any session. In a chat, OpenWaggle also copies the file into the chat's folder, whatever its type, so the agent can open it with a program. Your original is never changed.

**Files** in the chat's header lists the files you added and the files the agent made. **Open folder** shows the folder in your file manager, and **Copy path** copies where it is.

## Move a chat to a project

1. Wait for the agent to finish.
2. Open the chat's menu in the sidebar and choose **Move to project…**.
3. Pick the project and choose **Move**.

The conversation keeps its title and its link. It leaves **Chats** and appears under the project. Your next message runs in the project's folder, with the project's instructions and settings.

Files stay in the chat's folder, and **Files** still lists them. Scheduled wake-ups move with the conversation. Workers the chat already started stay where they are. You cannot move the session back.

## Archive or delete a chat

Archiving a chat keeps its folder. Deleting a chat moves its folder to the Trash, or the Recycle Bin on Windows. The dialog says how many files are in it before you confirm.

## Give every chat the same instructions

Open **Settings > TBD** and write what every chat should know under **Chat instructions**, such as the language to answer in. Every chat receives the text. Sessions in a project do not.

## Schedule a chat, or give it workers

A [scheduled task](/docs/using-openwaggle/scheduled-tasks) can wake a chat, or start a new chat each time it fires. A chat can also start [workers](/docs/using-openwaggle/hives-and-sessions). They work in the chat's folder.
```

## New paragraph: `configuration/approvals-permissions.md`

Add under **What these settings do not protect**, after the paragraph about the terminal.

```md
A [chat](/docs/using-openwaggle/chats) has no project, and it is not confined to its own folder either. The agent in a chat can read and change files anywhere your user account can, exactly as it can in a project.
```

## New guide: `using-openwaggle/web-search.md`

```md
---
title: "Web search"
description: "Let the agent look things up and read web pages, choose the search service, and see where your question goes."
section: "Using OpenWaggle"
kind: "guide"
---

Web search lets the agent look something up and read the pages it finds. It is on in every chat and every session until you turn it off.

## Know where your question goes

Each search sends the text of the question to a search service. That is Exa by default, or OpenAI when your model runs on a ChatGPT sign-in. The line in the conversation names the service, for example **Searched the web with Exa**.

Your computer fetches the pages the agent opens from the results.

## Choose a service

Open **Settings > Web search**. Under **Search with**, keep **Automatic** or pick one service. A service that needs a key cannot be picked until you add one.

To add a key, choose **Add key** beside the service, paste the key and choose **Save**. OpenWaggle keeps keys in its encrypted secret store, not in a file.

## When a service reaches its limit

Exa's free route has a limit, and Exa does not publish the number. When any service reaches its limit, OpenWaggle tries the next one in **Order for Automatic**, under **Advanced**. With none left, the agent searches in the [browser preview](/docs/developer-workflow/browser-preview) and tells you that it did. That works, but it is slower. Add a key or a second service to avoid it.

## Turn web search off

Turn off the switch at the top of **Settings > Web search**. The agent then answers from what the model already knows and cannot check anything current.

## Change the advanced settings

**Advanced** holds the settings most people never need.

| Setting | What it does |
| --- | --- |
| **Order for Automatic** | The services Automatic tries, and in what order. |
| **Your own search service** | Adds a service that takes a question and returns a list of results. |
| **PDFs** | Where a PDF is turned into text. The default is your computer. |
| **Pages that refuse a visit** | Lets a hosted reader fetch a page that blocks a direct visit. The page address goes to that service. Off by default. |
| **GitHub links** | Clones a repository to read its files. On by default. |
| **YouTube and video** | Answers questions about a video. It needs Gemini. |
| **Browser sign-in for Gemini** | Uses the Google sign-in in your browser. It reads that browser's cookies. Off by default. |
| **Summaries** | Has a small model summarize results first. It uses your model's credits. Off by default. |
```
