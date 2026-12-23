---
status: accepted
---

# A Chat is a Session with no project and no sandbox

OpenWaggle asked for a project folder before the first message, so someone who only wanted to ask a question had nowhere to start. A **Chat** is a Session that belongs to no project. OpenWaggle creates a **Chat folder** for it under `~/.openwaggle/chats/`, and the agent works there with the same access as a Session in a project. A Chat uses the same default access mode as a Session in a project (YOLO when this was decided; Ask for Approval for a new install since the ADR 0023 amendment of 2026-12-15), and nothing confines the agent to the Chat folder. Chats get their own sidebar section above Projects, and the empty app opens on a new Chat.

Issue #577 built this. The user docs are the Chats guide (`website/src/content/docs/using-openwaggle/chats.md`), and Approvals and permissions and Security and privacy repeat that a Chat is not a sandbox.

## What a Chat is

- **No project in the data.** `sessions.project_path` is null and the Chat folder is a third kind of Workspace resource beside the local checkout and the managed worktree. A Chat has no Session environment mode and reads app-wide settings, global skills, global MCP servers and global Pi packages.
- **Its folder is a place, not a boundary.** The folder is named from the date, the first words of the first message and a short id, and is never renamed. Archiving keeps it. Deleting the Chat moves it to the OS Trash, and the dialog says so.
- **Attached files land in it.** A file attached in a Chat is still sent as today, and a copy of any type goes into the Chat folder so the agent can run programs on it. The original is never touched. Sessions in a project are unchanged.
- **It can move to a project, once.** While idle, **Move to project…** rebinds the same Session, with its transcript, title and link, to a project. The next message runs in the project's folder with the project's instructions and settings. Nothing is copied, and the Chat folder stays with the Session until the Session is deleted. Heartbeats into it keep firing. Its Worker Sessions stay where they are, as they do in today's handoff between worktrees.
- **It keeps everything that works without a project.** Workers, which share the Chat folder. Heartbeats, and Launch schedules that start a new Chat at each run. Browser, Files, Terminal, Session Tree and Resources. Changes and Project Actions are hidden because they act on a project.
- **People learn its reach from the access pill and the docs.** There is no extra warning inside a Chat. The user docs say that a Chat can read and change files anywhere on the computer, run commands and reach the network, and that the access pill is where to see and change its mode.

## The agent in a Chat is a general assistant

OpenWaggle writes the opening instructions for a Chat and Pi keeps writing them for a Session in a project. Pi's opening is "You are a coding assistant", which is wrong for someone splitting a rent bill. Setting Pi's `customPrompt` also stops Pi from writing its `tools`, `rules` and `docs` sections, so OpenWaggle rebuilds those for a Chat from `systemPromptOptions` in `before_agent_start`.

The opening names the Chat folder, says attached files are copied there, and tells the agent to say what it changed outside the folder and to ask before it deletes or overwrites anything outside it. That last line is an instruction the model can ignore. **Chat instructions**, one text box in Settings, are added after the opening in every Chat and in no project Session. A user's own `SYSTEM.md` in Pi's folder replaces the opening, as it replaces Pi's. A Chat moved to a project gets Pi's prompt from its next message.

## Considered Options

- **A write wall.** The agent reads everything and writes only inside the Chat folder, as Codex's `workspace-write` does. A six-line `sandbox-exec` profile did this on macOS: real programs ran and writes outside were refused. It was rejected because the maintainer does not want a Chat to do less than a project Session, it was never tried on Windows or Linux, and [ADR 0051](0051-openwaggle-is-the-gui-for-the-pi-ecosystem.md) removed the only OS sandbox OpenWaggle had because the agent's shell was never inside it.
- **A full wall** with `@anthropic-ai/sandbox-runtime`. Windows needs an administrator prompt, and it is a new dependency.
- **A locked box** built on `just-bash` and Pyodide. It cannot run the user's own programs, which is most of what a Chat is asked to do with a file.
- **A hidden scratch project**, T3 Code's model, where every no-project thread belongs to one invisible project. It keeps `project_path` non-null. It was rejected because every project feature would then need to know that one project is not a project, and because moving a Chat to a real project would still be a cross-project move.
- **A warning inside each Chat.** T3 Code shows none, and the pill already states the mode. The docs carry the explanation.
- **Pi's opening plus a few lines for Chats.** Cheaper, and the prompt stays byte-identical to Pi's. Rejected because the agent in a Chat is not a coding agent.

## Consequences

- About 470 files in `src/main` and 320 in the renderer mentioned `projectPath`. Each one that assumed a project had to handle none. The known blockers were `session-manager.ts`, `composer-submission-support.ts`, `ComposerAttachButton.tsx`, `WelcomeScreen.tsx`, the handoff admission that requires the same project, and `sessions-tool-schedule-command.ts`, which required `projectPath` for a Launch schedule. A Chat's agent may now leave `projectPath` out of a Launch schedule to start a new Chat each run.
- The memory rule that the sidebar is Projects-only is replaced. Other projectless sections, such as a cross-project Queen home, are still out.
- A Chat's opening differs from Pi's, so the comment in `agent-run-context-extension.ts` that the prompt is never replaced names one exception. Moving a Chat changes the opening once, which costs one prompt-cache miss. Every Run builds a fresh runtime (see the last consequence below), so the new opening arrives with the next Run and no running Session has its preamble changed.
- A Scheduled task is no longer always owned by a project. The Scheduled panel in a Chat lists the Heartbeats into it and the Launch schedules with no project. Both are stored with no project, which needed no migration. A Heartbeat follows its Session, so it keeps firing after its Chat moves to a project. Only the person, or a task acting for them, starts a Chat. A client profile or a project-limited agent cannot.
- A daily Launch schedule with no project creates a Chat folder per run. **Archive finished runs** shortens the list, but the folders stay on disk. Integration tests cover both.
- Workers share their Queen's Chat folder and do not own it. No path makes a Worker a root Session, and forking a Chat's Worker, the one way to start a root from it, is refused. If such a path is ever added, deleting the owner keeps the folder while another Session still works in it and says where it is.
- [ADR 0042](0042-cross-project-session-reach-and-session-scratch-directories.md) lets a root Session's agent start and message Sessions in every project, so a Chat's agent can too. An integration test launches into a named project and follows up there. A launch or create that leaves the project out is refused and tells the agent to name one.
- As built, deleting any Session that owns a Chat folder names the folder and counts its files, from the sidebar, the Hive panel and Settings > Archived items. For a Session moved to a project, the dialog says the folder it started in moves to the Trash and the project's files stay. The app asks the Host which folder the Session owns (`sessions:chat-folder-contents`). Deleting several archived sessions at once, and removing a project, say how many Chat folders move to the Trash. They ask `sessions:owned-chat-folder-count`, also in revision 33, which counts the Sessions among them that own one in `session_chat_folders`. The user docs say so. Removing a project also deletes a moved Chat's earlier Workers with it, counts them in its confirmation, and names a Chat folder the Trash refused, as Delete does.
- The Session Host deletes Chats, so it calls `trashItem` itself. Automation (`OPENWAGGLE_AUTOMATION=1`) blocks that call, so a hidden QA app sees the Trash refuse and keeps the folder.
- A moved Chat's next Run opens the same Pi file with the project as its folder, because every Run builds a fresh runtime from the file. The agent keeps the earlier conversation and gets the project's prompt, context files, skills, extensions and MCP. Pi leaves the file under the Chat folder's Pi directory with its header unchanged, so `pi --resume` lists it from the Chat folder only. Heartbeats into a moved Chat take its project.

## Amendment (2026-12-18): Projects come before Chats, and the person chooses the order

Built with ADR 0093, which records the rest of the sidebar's sections.

- Projects come before Chats by default. Chats above Projects put the section that grows fastest first: eight Chats took 417px and the Projects heading started about 640px down, below the fold of a 720px window.
- Which of the two comes first is the person's choice (**Section order** in `CONTEXT.md`), and the default is only where it starts. Only Projects and Chats swap. Every other Sidebar section keeps its place: a free order for all of them was considered and dropped, because each section would then need a rule for its height in every position.
- Projects takes the spare height in either position and scrolls inside itself. Chats is as tall as its rows up to a height the person sets by dragging its edge, then scrolls inside itself. Neither section can push the other.
- A section with nothing to list shows its heading alone and gives its space to the others. A new install with no project therefore still opens on its Chats, which is what the original order was for. The fold follows the content and is not saved, so the first project gets its space without the person undoing anything.
- Rejected: keeping Chats first as a bounded section. It needs no amendment, but Projects would start about 185px lower in every window.
- Everything else in this ADR stands: a Chat is a Session with no project, and the empty app opens on a new Chat.

## Amendment (2026-12-22): Project Sessions accept copy-only files in a Session-owned folder

Reported on issue `#688`: attaching a screen recording (`.mp4`, `.mov`, `.webm`) or any other binary file failed in a project Session while succeeding in a Chat.

- **Copy-only attachments work in every Session.** Both project Sessions and Chats accept any file type. Recognized video extensions (`.mp4`, `.m4v`, `.webm`, `.mov`, `.mkv`, `.avi`, `.ogv`) get their `video/*` MIME type and keep `kind: 'file'`; unrecognized types stay `application/octet-stream` with `kind: 'file'`.
- **Copy-only files stay on disk, never in SQLite base64.** Preparing a copy-only `file` streams it into `<userData>/staged-attachments/` up to a 256 MiB crash-guard cap (excluded from the 20 MiB text/PDF document total) with empty `source_base64` in `session_prepared_attachments`. Unbound staged files are removed on discard, expiry, and startup sweep.
- **Project Sessions keep copies outside the repository.** On delivery in a project Session, the Host stream-copies copy-only `file` attachments into `<userData>/session-attachments/<sessionId>/` with exclusive creation (`0600`) and auto-numbering, leaves the original untouched, and tells the agent `Copied to: <path>`. Deleting the Session removes its `<userData>/session-attachments/<sessionId>/` directory. Chats keep copying every attachment into `~/.openwaggle/chats/<folder>/`, streaming from staged disk files for `kind: 'file'`.
- The main bundle's budgets change against origin/main (3c7c43c89, after ADR 0097), each by whole quanta: `main.startup.cli-node.bytes` from 9,240,576 to 9,306,112 (+1 × 65,536) for disk-backed attachment staging, Session-owned attachment copies, and Pi `model.inputLimits` enforcement. Alongside it, `renderer.chat-surface.bytes` moves from 872,448 to 880,640 (+2 × 4,096), `renderer.chat-ready.requests` from 140 to 141 (+1 × 1), and `renderer.chat-ready.chunks` from 134 to 135 (+1 × 1) for the whole-chat drop zone and lazy video keyframe extractor.
