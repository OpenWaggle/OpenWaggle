---
title: "Chats"
description: "Talk to an agent without choosing a project folder, know what it can reach, and move the conversation into a project later."
order: 1
section: "Using OpenWaggle"
kind: "guide"
---

A chat is a session with no project. Use one to ask a question, work on a file, or plan something that has no repository yet. OpenWaggle gives each chat a folder of its own, but that folder is not a boundary. The agent in a chat has the same tools and the same access to your computer as an agent in a project.

## Know what a chat can reach

A chat is not a sandbox. Its agent can read and change files anywhere your user account can, run commands and programs, and reach the network, exactly like a session in a project. The chat's folder is where the agent puts the files it makes. Nothing keeps it inside that folder.

The access menu beside the message box shows what the agent may do without asking you, and it is where you change that. It reads **YOLO** or **Ask for approval**, and opening it switches the chat between **YOLO (Full Access)** and **Ask for Approval**. A new chat starts with the **Default access mode** from **Settings > Permissions**, which is **Ask for Approval** on a new install. With YOLO, the agent acts without asking. **Ask for Approval** asks before protected actions, such as calling an MCP tool or opening the browser preview. It does not ask before the agent reads or edits a file, runs a shell command or searches the web. No mode makes a chat read-only. [Approvals and permissions](/docs/configuration/approvals-permissions) explains both modes.

OpenWaggle tells the agent in a chat to say what it changed outside the chat's folder, and to ask you before it deletes or overwrites anything there. Those are instructions to the model. Nothing enforces them, and a model can ignore them. Keep a backup of anything you cannot lose.

## Start a chat

1. Click **+** on the **Chats** heading, choose **No project (New chat)** in the **New session** picker, or press `Cmd+Option+N` on macOS or `Ctrl+Alt+N` on Windows and Linux.
2. Type your message and send it.

OpenWaggle doesn't ask for a folder. When you send the first message, it creates one for the chat in `~/.openwaggle/chats/`, named from the date, the first words of your message and a short code, such as `2026-12-04-split-the-rent-bill-3f9a2c1d`. A message with no Latin letters or digits gets the word `chat` instead. [Data locations](/docs/reference/data-locations#chat-folders) has the exact rule. The folder keeps that name when you rename the chat.

The sidebar lists chats under **Chats**, below **Projects** unless you swap the two. A chat you pin moves to **Pinned**, like any session. [The sidebar](/docs/using-openwaggle/sidebar) explains how to swap the sections and how tall **Chats** grows. When no project is open, OpenWaggle starts on a new chat.

While a chat is open, no project is open, so Shift+clicking **New session** starts another chat. Clicking **New session** in the toolbar (or pressing `Cmd+N` on macOS or `Ctrl+N` on Windows and Linux) opens the project picker so you can choose any project or start a new chat.

A chat uses your app-wide settings: the default model and access mode, and your global skills, MCP servers and Pi packages. Project settings and project instructions don't apply to it.

## Give every chat the same instructions

The agent in a chat gets OpenWaggle's own opening instructions for a general assistant, in place of Pi's instructions for a coding agent. They name the chat's folder, say that attached files are copied there, and ask for plain answers. A session in a project keeps Pi's instructions.

To add your own, open **Settings > General** and write them in **Chat instructions**, under **Chats**. Put there what every chat should know, such as the language to answer in. OpenWaggle saves the text when you click away from the box or leave Settings, and each chat's agent reads it after OpenWaggle's instructions from its next message. Sessions in a project don't get it.

With [Memory](/docs/using-openwaggle/memory) on, the agent in every chat also reads your Personal notes and can save new ones.

If you wrote your own `SYSTEM.md` in Pi's agent folder, it replaces OpenWaggle's opening in a chat, as it replaces Pi's in a project. The agent is still told the chat's folder, and your chat instructions still follow.

## Work with files

Attach a file as you do in any session, with **Attach files** in the **+** menu or by dropping it anywhere on the chat area. In a chat, OpenWaggle copies every attached file into the chat's folder and tells the agent where the copy is, so the agent can open it with a program. This works for every type of file, including videos, spreadsheets and archives. A file OpenWaggle cannot read as text reaches the agent as that copy. Your original file is never changed. If the folder already has a file with that name, the copy gets a number, such as `report (2).xlsx`. [Attachments and voice input](/docs/using-openwaggle/attachments-voice) has the size limits.

**Files** in the chat's header shows how many files the folder holds. Click it to see **Files in this chat**, with the files you attached under **You added** and the ones made in the folder under **Made here**. Click a file to open it beside the conversation. **Open folder** shows the folder in your file manager, and **Copy path** copies where it is.

## Use panels and the terminal

A chat offers the right panel's **Scheduled**, **Browser**, **Files**, **Session Tree**, **Resources** and **Hive**. **Files** and **Go to file** show the chat's folder, and a new terminal starts in it. Before the first message the chat has no folder yet, so those panels read **Available after the first message**.

Some things act on a project, so a chat doesn't have them:

- **Changes** and **Project Actions** on the panel rail, and the commit button in the header.
- A checkout, worktree or branch to choose. Before a chat's first run, OpenWaggle doesn't pull with Git as it does in a project, even when the folder is inside a repository.
- [Sequential Waggle](/docs/using-openwaggle/waggle-mode), which needs a project. A chat can start a Parallel Waggle, whose attempts are chats.
- Forking and cloning. A chat's messages have no **Fork from here**, and its menu has no **Clone to new session**. **Ask other models** still works, and each model you ask answers in a chat of its own.

## Move a chat to a project

1. Wait for the agent to finish. While a run is going, the menu item is dimmed and says **Available once this chat finishes its run.**
2. Hover over the chat in the sidebar and click **⋯**, or right-click it, then choose **Move to project…**.
3. Pick the project under **Project** and choose **Move**. The dialog reminds you that the next message runs in the project's folder and that the chat's files stay where they are.

The list has the projects you opened in OpenWaggle. To move a chat into another folder, open that folder as a project first.

The chat stays the same session, with its messages, title, pin and link. It leaves **Chats** and appears under the project, and a line that reads **Moved to** and the project's name marks the place in the conversation. Your next message runs in the project's folder, with the project's settings and instructions, and with Pi's instructions in place of the chat ones. Your chat instructions no longer apply.

Nothing is copied into the project. The chat's files stay in its folder, and the header's **Files** button still lists them, under **Files from the chat**. Heartbeats into the chat move with it and keep firing. Workers the chat already started stay in its folder. Workers started after the move work in the project.

The move is one way. A session in a project cannot become a chat.

## Archive or delete a chat

**Archive session** in the chat's menu archives the chat and keeps its folder.

**Delete session** asks first. The dialog says that the chat's folder moves to the Trash, the Recycle Bin on Windows, and how many files are in it. A worker of a chat shares its parent's folder, so deleting the worker leaves the folder alone. Deleting a chat also deletes the workers under it. In three cases OpenWaggle still deletes the chat, leaves the folder where it is and tells you the path: the folder cannot be moved to the Trash, the folder is not inside `~/.openwaggle/chats/`, or another session still works in it.

A deleted chat no longer shows up when the agent searches your past chats, and the dialog says so. If the chat saved notes, the dialog also has a checkbox, **Also delete the 2 notes this chat saved**, with the real count. It starts off, so the notes stay unless you tick it. **Show notes** lists them first. A session in a project gets the same checkbox, worded for a session.

![The delete dialog of a chat that saved notes, with Also delete the 2 notes this chat saved unticked and the two notes listed](/screenshots/memory-delete-chat.png)

A session you moved out of **Chats** still owns the chat's folder, so deleting it moves that folder to the Trash too. Its confirmation names the folder it started in and how many files it holds, and says that the project's files stay. The confirmation for deleting several archived sessions at once says how many chat folders move to the Trash, and it counts chats and sessions moved out of **Chats** alike. The confirmation for removing a project says how many of its sessions came from **Chats**, because their chat folders move to the Trash with them. Removing the project also deletes the workers such a session started while it was a chat, which stay in its folder, and the confirmation counts them with the project's sessions. If the Trash refuses a chat folder, the project is still removed and OpenWaggle tells you where the folder stayed.

## Schedule a chat, or give it workers

A [scheduled task](/docs/using-openwaggle/scheduled-tasks) made in a chat runs **Into this chat**, which wakes this conversation, or **New chat each time**, which starts a new chat with a folder of its own each time it fires. The [**Scheduled tasks** page](/docs/using-openwaggle/sidebar#open-a-page) lists them under **Chats**.

The agent in a chat can start [workers](/docs/using-openwaggle/hives-and-sessions). They belong to no project, work in the chat's folder and get the chat instructions. The Hive panel shows their workspace as **Chat folder**. The agent can also find, message and start sessions in your projects, as an agent in a project can. To start one, it has to name the project.
