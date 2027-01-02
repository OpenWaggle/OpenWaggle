# Changelog

What changed in each OpenWaggle desktop release, newest first. The website shows the same notes at [openwaggle.ai/changelog](https://openwaggle.ai/changelog/), and every release after 1.0.0-beta.43 publishes its entry as its GitHub Release notes. Builds before 1.0.0-beta.1 are listed only in [GitHub Releases](https://github.com/OpenWaggle/OpenWaggle/releases).

Each release PR writes its version's entry from the titles of the pull requests merged since the previous release: breaking changes, features, fixes and performance work. A Stable release's entry starts with the hand-written notes under `[Unreleased]`, which say what the release means for you; prereleases leave them for the next Stable release. Write those notes on `main` and leave the entries as the release PR wrote them.

## [Unreleased]

1.0.0 is OpenWaggle's first Stable release. These notes cover the whole 1.0.0 line, from 1.0.0-beta.1 through the release candidates, so if you are coming from a 0.x alpha, these are the changes that affect you.

### Compatibility from 1.0.0

From 1.0.0 on, version numbers follow semver for a defined set of covered surfaces. A change that breaks one of them ships only in a new major version, such as 2.0.0.

- Your data: sessions, settings, projects, credentials and the Session Host database. Every later 1.x release opens data written by an earlier 1.x release and migrates it forward. Downgrades are not supported.
- The `openwaggle hive`, `access`, `schedules`, `agents`, `mcp`, `recovery`, `status` and `host` commands, including their JSON and JSONL output, and the JSON output of `openwaggle update --check --json`. New fields can appear. Existing commands, flags and fields are not removed or renamed.
- The error kinds and exit codes of every `openwaggle` command. A refusal code keeps its kind. New kinds can appear.
- The `cursor`, `event` and `resync-required` records of `hive watch --jsonl`, `hive exports-watch --jsonl` and `run --jsonl`'s events. The bodies of `session-transport` and `session-waggle-transport` events follow Pi and are not covered.
- Session Control through the OpenWaggle MCP server's `openwaggle_hive` tool. An existing contract version keeps its meaning.
- The Agent-definition schema. A definition that is valid in 1.0.0 stays valid in 1.x.
- Scheduled tasks: the `openwaggle schedules` command, the `schedules:read` and `schedules:manage` capabilities, the `schedule_*` actions of the agent's `hive` tool, and Background start.
- Supported platforms: macOS 13.4 or later on Apple silicon and Intel, Windows 10 or later on x64, and Linux x64 with glibc 2.35 or later, such as Ubuntu 22.04, Debian 12 and Fedora 36. A minimum can rise in a minor version only once the OS vendor has ended support for that version, or when a supported Electron release requires it, and the release notes say so.

The extension host contract follows the `@openwaggle/extension-sdk` package's own versions. Pi extensions, skills and prompts follow Pi's compatibility. UI layout, wording, default settings and keyboard shortcuts can change in any release. The full rules are in [Release, versioning and CI/CD](https://github.com/OpenWaggle/OpenWaggle/blob/main/docs/release-and-versioning.md#v1-compatibility-promise).

### Renamed to hive before 1.0.0

If you script OpenWaggle or connect other agents to it, the coordination tool and its command line have new names. The old names are refused, with no alias.

- `openwaggle sessions …` and `openwaggle delegations …` are now `openwaggle hive <action>`. Each subcommand is flat and matches the agent's tool action, for example `hive follow-up`, `hive delegation-accept`, `hive delegations-list`, `hive queue-withdraw` and `hive request-respond`. `hive approval-respond` replaces `requests respond --approve`, and `hive authorization-set <id> inherit` replaces `authorization clear`. Exports use `hive export-create`, `hive export-cancel`, `hive exports-list`, `hive exports-read`, `hive exports-wait` and `hive exports-watch`.
- `openwaggle agents list` and `openwaggle agents search` are now `openwaggle hive agent-definitions-list` and `openwaggle hive agent-definitions-search`. The other `openwaggle agents` commands keep their names.
- The OpenWaggle MCP server's tool is now `openwaggle_hive`. An MCP client that calls `openwaggle_sessions` gets a tool-not-found error, so update its config. The tool's existing operations and their JSON are unchanged, and it adds `agent-definitions-list` and `agent-definitions-search`, which return the names and descriptions of the Agent definitions in a project the client is allowed to read.
- The agent's coordination tool is now `hive`. An Agent definition file that lists `sessions` under `tools` must list `hive` instead. Until it does, OpenWaggle reports `sessions` in it as an unknown reference. Sessions already created from such a definition are updated once, the first time you start the new version, so they keep the `hive` tool. Older conversations still show their `sessions` calls, as an unrecognized tool.
- Some outputs change. `openwaggle hive agent-definitions-list --json` and `openwaggle hive agent-definitions-search --json`, formerly `openwaggle agents list --json` and `search --json`, answer in the Hive response envelope, for example `{"schemaVersion":1,"type":"response","command":"hive agent-definitions-list","result":{"definitions":[…]}}`, instead of `{"schemaVersion":1,"result":[…]}`. Their errors use the Hive error envelope, `{"schemaVersion":1,"type":"error","error":{"kind":…,"message":…}}`, instead of `{"schemaVersion":1,"error":{"message":…}}`. The human-readable output of the delegation commands now uses the Hive CLI format, which titles a result after its operation or effect. The separate Delegations format is gone.
- `openwaggle schedules` and `openwaggle access` keep their names. The CLI guide moved to [Hive CLI](https://openwaggle.ai/docs/developer-workflow/hive-cli), and the old page redirects there.

### Ordinary flags instead of inline JSON before 1.0.0

No `openwaggle hive` or `openwaggle access` flag takes inline JSON any more. The old flags are refused with no alias, and the error names the flags that replaced them. The `openwaggle_hive` MCP tool and the agent's `hive` tool keep their structured parameters.

- `hive approval-respond <session> <run> <request>` takes `allow` or `deny`, and `--for once|session|project` to keep an approval. It replaces `--response-json`.
- `hive request-respond` replaces `--response-json` with one answer flag: `--choice <item>`, `--text <text>`, `--stdin` or `--input-file <path>`, `--confirm` or `--decline`, `--acknowledge`, `--value-file <path|->` for an extension's JSON value, or `--dismiss`. It reads the pending request first and refuses a flag that does not fit its kind, so its profile also needs `sessions:read`. A request that is no longer pending exits with `not_found` (5). For a request it does not list, the CLI asks the Session Host why, so a missing capability still exits with 4, and a retry with the same `--idempotency-key` replays the recorded answer for `--choice`, `--confirm`, `--decline` and `--value-file`. A refusal the CLI meets before it sends the command, such as a refused first read, goes to stderr, and the error envelope carries the Session Host's `code`. `--choice` refuses an item the request does not list as a usage error. An approval request gets the Session Host's answer, whether or not the caller can see it: `capability_denied` (4) without `sessions:respond`, or `interaction-mismatch` (6) with it.
- `hive delegation-claim` replaces `--claim-json` with `--read`, `--write`, `--read-tree`, `--write-tree`, `--read-resource` and `--write-resource`, each repeatable.
- `hive delegation-submit` and `hive delegation-verify` replace `--evidence-json` with `--evidence-command`, `--evidence-diff`, `--evidence-note`, `--evidence-artifact` and `--evidence-source`.
- `hive delegation-propose-amendment` and `hive delegation-amend` replace `--specification-json` with the `spawn` task flags plus `--objective`, `--depends-on <delegation-id>[:accepted]` and `--handoff`, and `--no-*` flags that empty a field. A field you leave out keeps its current value, and `delegation-amend --proposal <id>` applies the proposal as proposed, with no change flags. The changes apply to the revision the command names, so a retry with the same `--idempotency-key` replays. These commands read the delegation first, so their profile also needs `delegations:read`.
- `--request-json <path|->` on the message commands is now `--request-file <path|->`.
- `access profiles create` and `update` replace `--management-envelope-json` with `--manage-capability`, `--manage-all` or any of `--manage-project`, `--manage-session` and `--manage-hive`, and `--manage-export-root`, `--manage-attachment-root` and `--manage-authorization`. They apply only to a profile that gets `access:profiles`.
- `openwaggle run` prints these flags when it shows how to answer a question from another terminal.

### Machine output changes before 1.0.0

From 1.0 the `--json` and `--jsonl` output of the `hive`, `access`, `schedules`, `agents`, `mcp`, `recovery`, `status` and `host` commands, and of `update --check --json`, is covered by semver, and so are the error kinds, exit codes and watch records. A few parts of it change once now, so scripts written against the betas may need an update.

- The envelope's `command` is the whole command after `openwaggle`, for example `"command":"hive list"`, `"schedules list"`, `"host stop"` or `"access profiles list"`. Before, `hive` and `schedules` printed only the action, such as `"list"`, `host` printed `"host-stop"` and `"host-start"`, `host status` printed `"status"`, and `mcp registry search`, `get` and `add` printed `"mcp registry"`.
- `openwaggle schedules export` prints `{"schemaVersion":2,"type":"scheduled-tasks","tasks":[…]}` instead of a bare array, with or without `--json`. Version 2 added Launch schedules that start a new chat. `schedules import` reads the bare array and both versions, for all of 1.x, and refuses an export from a newer OpenWaggle with a message to update. `schedules import --json` always answers with an array, also for one task.
- A `hive watch --jsonl` or `hive exports-watch --jsonl` event record is now `{"kind":"event","cursor":…,"timestamp":…,"event":{"kind":…,"sessionId":…}}`, beside the `cursor` and `resync-required` records. Before, an event record had no `kind` and carried the event in `payload`, and a resync record named itself in `status` instead of `kind`. `openwaggle run --jsonl` prints its events as the same `event` records. Skip record kinds you do not know. The bodies of `session-transport` and `session-waggle-transport` events follow Pi and can change in any release, so read stable state with `hive read` or `hive status`.
- A watch that ends with a `resync-required` record exits with 9, the new `resync_required` error kind, instead of 1.
- The Session Host now names the kind of every refusal. Rejected outcomes and query errors carry `kind` beside `code`, the CLI exits with that kind's code, and every `openwaggle_hive` MCP tool error for a refusal, by the Session Host or by the server's own grants and scope, starts with the code and its kind, such as `target_scope_denied (authorization): …`. Some refusals exit differently than in the betas. For example, a missing delegation `reason` or an empty report is now a usage error (exit 2) instead of a conflict (6), and `parent_required` and `worker_required` are authorization errors (4). The full list is in [Hive CLI](https://openwaggle.ai/docs/developer-workflow/hive-cli#exit-codes-that-changed-before-10).
- A `type: "error"` envelope on stderr can carry an optional `code`, the Session Host's refusal code, when the failure was a Session Host refusal. That covers a refusal sent as an error, such as `capability_denied`, and one the CLI learns before it sends a command, such as a refused first read in `hive request-respond`. The field is covered by semver; its values are the Session Host's refusal codes, and new ones can appear.
- `openwaggle access profiles` answers `target_profile_revoked` for a change to a revoked profile and `target_profile_not_found` for a name that does not exist, instead of `profile_revoked` and `profile_not_found`. Their exit codes stay 6 and 5. `profile_revoked` and `profile_not_found` now mean only that your own profile was revoked or deleted.

### Updates and installation

- Settings > General > About & Updates has three update channels: Stable, Beta and Alpha. Stable is the default. Beta and Alpha also receive release candidates, and Stable never does. Changing channel never downgrades you.
- Restart to update installs the update on the first try and reopens OpenWaggle. If agent work is running in any session, it offers Restart when idle, Restart now and Cancel. Restart when idle is the default. It waits as long as the work takes and shows how many runs it is waiting for.
- Quitting the app never installs a downloaded update. An update installs only when you choose Restart to update, run `openwaggle update`, or run the install script.
- If an update did not install, OpenWaggle tells you the next time it opens. On macOS, when OpenWaggle was still running during the install, the message says so and names the usual causes: reopening the app too soon, or an `openwaggle` command such as `openwaggle mcp serve`.
- Updates download only the parts of the app that changed, after the first update following a manual install.
- On Intel Macs, image processing, the clipboard and browser cookie import work. The 1.0.0 betas shipped only the Apple silicon builds of those components.
- OpenWaggle no longer opens on macOS 12, because Electron 45 needs macOS 13. macOS 12 was already below the supported 13.4. A Mac on macOS 12 is not offered the update and keeps the version it has.
- macOS builds are signed and notarized. The Dock icon now fits macOS's rounded-square shape instead of sitting on a grey tile.
- The install script now runs from a short address, `curl -fsSL https://openwaggle.ai/install | bash`, instead of its `raw.githubusercontent.com` address, which still works. Running it again keeps your update channel; set `OPENWAGGLE_CHANNEL` to switch. Versions up to 1.0.0-beta.37 can't report their channel, so a re-run over one of them saves the default channel instead; set `OPENWAGGLE_CHANNEL` that one time to stay on another. The script no longer installs a version older than the one you have, and stops with status 2 before it downloads anything, as `openwaggle update --version` does.
- The install script opens OpenWaggle when it finishes, unless you are on SSH, in CI, without a display, or pass `--no-launch`. Before it replaces an installed app, it asks about running agent work the same way Restart to update does.
- `openwaggle update` never installs under an open app. With the app open, it tells you to use Restart to update instead.
- `openwaggle update --check --json` prints the check as JSON, `{"schemaVersion":1,"type":"response","command":"update","result":{…}}`, with your saved update channel in `savedChannel`.
- The background Session Host now exits a few minutes after its last work ends, unless a Scheduled task is enabled. Before, it kept running.

### Sessions and chat

- New sessions get a short generated title a moment after the first message. Rename a session by double-clicking its title, pressing F2, or choosing Rename session. A title you set is never replaced. Regenerate title asks for a new one from the whole conversation. Choose which model writes titles, or turn them off, in Settings > Connections > Title model.
- Queued messages show in the transcript as soon as their own run starts. A steered message shows as Queued until the agent reads it, and goes back to the queue if the run stops first. You can edit, reorder, pause and resume the queue.
- The thinking level is now a session setting, like the model. The model and thinking pickers are locked while a run is active.
- Every session has a link, `openwaggle://sessions/<id>`. Copy it from the session menu, the command palette or `Cmd+Option+L` (`Ctrl+Alt+L`). Clicking one in a conversation, or opening it from another app, selects that session. Agents and the CLI accept a link anywhere they take a session ID.
- Your messages offer Edit from here and Fork from here. A finished reply offers Continue from here and Fork from this response. Fork and clone now save reliably, keep their visualizations, and are named after their source.
- Expanding an edit in the transcript shows the file's diff, with copy buttons and a link that opens the file at the first change.
- Each tool row starts with an icon for its kind, and a failed row turns red. Rows that coordinate Workers name the Worker they act on.
- After you send a message, it stays near the top of the view while the reply streams, instead of jumping down when the agent starts using tools.
- Line breaks you type or paste into a message are kept.
- While a run is finishing, the chat shows what an extension is still doing, and offers Stop if that takes more than a second.
- Screenshots and images that agents embed by file path now show in the chat and under Sources. Inline visualizations load reliably and keep the choices you made in them.
- A long paste that becomes a `Pasted Text` attachment shows once in the transcript, with its attachment. Before, it showed a second time, without the attachment.
- The command palette, Go to file and Search project contents take typing, the arrow keys and Enter as soon as they open. Closing one puts the focus back where it was.
- OpenWaggle shortens paths with `~` only for your own home folder. Before, it guessed the home folder from the path, so another user's folder could show as `~`.

### Notifications

[Desktop notifications](https://openwaggle.ai/docs/using-openwaggle/notifications) are new. OpenWaggle shows a notification and plays a sound when a session needs you or has finished, so you can work in another app while it runs.

- Four kinds notify. Needs you is for a session that waits for your approval or your answer, Workers included, and for a stuck Worker. The other three are Ready to read, Failed or interrupted, and Agent errors. They notify for a top-level session's run that you or a Scheduled task started, not for runs that another agent started. Failed or interrupted also covers a Scheduled task that OpenWaggle turned off because it needs your attention, unless it is a Heartbeat whose session you archived. A run you stopped never notifies.
- The Session Host sends them, so they keep coming with every window closed. Clicking one about a session opens OpenWaggle on that session.
- A session has at most one notification. Opening the session clears it, except Needs you, which stays until you answer the request or the Worker is no longer stuck. Archiving the session clears it too.
- Settings > Notifications turns each kind on or off, picks its sound, and sets what happens while OpenWaggle is focused. Show badge counts your notifications on the Dock icon, or shows a red dot on Windows. Show previews is off by default, so message text stays off your lock screen.
- Mute a session or a project from its menu in the sidebar. A muted session still notifies when it needs you.
- macOS asks whether OpenWaggle may show notifications the first time you start a run.

### Hives

- The new Hive panel on the right lists every Worker of a Hive at any depth, each under the session that created it. The tree hides archived Workers until you turn on Show archived. Turn on By next actor to group them into Needs you, a Waiting for group for each parent, Working and Closed, with archived Workers in a collapsed Archived group. The sidebar no longer lists Workers unless you pin them or search for them.
- When a Worker finishes, fails or asks for help after its parent has finished its turn, OpenWaggle starts a new run on the parent. A Queen that said it would report back when its Workers finish now gets a run to do it. The run starts with a Hive · Worker updates arrived line instead of a message from you. A parent whose last run was stopped or cut off waits until you send it something.
- OpenWaggle gives an agent that can create Workers the names and descriptions of its project's enabled Agent definitions, and asks it to use one when it fits a Worker's job. In the Hive panel, a Worker created from a definition shows an agent icon and a line such as `reviewer · High · <model>`, and the toolbar counts the sessions that run each definition.
- The `agent_definitions_list` and `agent_definitions_search` actions of the agent's `hive` tool read another project's definitions when the agent passes `projectPath`. Before, they ignored it and listed the caller's own project. Reading another project needs `sessions:create` and `sessions:discover`, so Workers can't.
- The agent's `hive` tool can search archived sessions with `includeArchived`, as `openwaggle hive search --include-archived` does. Archived sessions stay out of a search unless you ask for them.
- An agent in a top-level session you started from the app can now find, read, message, steer, interrupt, archive and start sessions in your other OpenWaggle projects. Workers, and runs started by a project-scoped CLI profile or MCP client, stay in their own project.
- Each session gets its own scratch folder, so agents in two sessions no longer overwrite each other's temporary files.
- Agents can look up and read the OpenWaggle documentation installed with the app.

### Chats and web search

[Chats](https://openwaggle.ai/docs/using-openwaggle/chats) are new. New chat in the sidebar starts a session with no project, for questions and tasks that are not about a codebase.

- A chat is not a sandbox. Its agent has the same access to your computer as a session in a project: it can read and change files, run commands and reach the network. The access pill in the composer shows that access and changes it.
- Each chat works in a folder of its own under `~/.openwaggle/chats/`. Files you attach are copied there, and the Files button in the header lists what is in it. Deleting a chat moves that folder to the Trash. Archiving keeps it.
- Move to project… turns a chat into a session of a project, once. Its files stay in the chat's folder.
- A chat can have Workers and Scheduled tasks. A Launch schedule can start a new chat each time instead of a session in a project.
- [Web search](https://openwaggle.ai/docs/using-openwaggle/web-search) is on by default, in chats and in project sessions. The agent can search the web and read pages from the first message. Each search sends your question to a search service: OpenAI when your model runs on a ChatGPT sign-in, otherwise Exa, then DuckDuckGo when Exa is at its limit or down. Turn it off, choose another service or add a key in Settings > Web search.
- OpenWaggle ships its own web search, so a `pi-web-access` package you installed for the `pi` command is not loaded in OpenWaggle, and its `web-search.json` is not read.

### Scheduled tasks

[Scheduled tasks](https://openwaggle.ai/docs/using-openwaggle/scheduled-tasks) are new. A Heartbeat sends a prompt into an existing session on a schedule, and only while that session is idle. A Launch schedule starts a new session in a project each time, with its own model, thinking level and workspace.

- The Session Host runs them, so they keep firing with every window closed. Background start can start the Host when you log in.
- Find tasks in the Scheduled panel of the Right panel, in Settings > Scheduled tasks, and in the Session Summary. You can also ask an agent to set one up.
- Runs missed while the Host was stopped collapse into a single catch-up run.
- Every Heartbeat needs a way to finish: a "Stop when…" outcome, an end date, a run limit, or Runs indefinitely. Heartbeats you created during the Beta run indefinitely and say they have no end.
- A Heartbeat can run a cheap Wake check command before each firing. When it finds nothing to do, the firing is recorded as skipped and no agent turn or model call happens. A Heartbeat pauses itself when its Run says it is done, or after 3 idle runs in a row, and tells you once, with Resume. It can also use its own, cheaper model for its Runs.
- Manage tasks from a terminal with `openwaggle schedules`.
- A task an agent set up runs as the task's owner, which is you or the CLI access profile it belongs to, within what that agent could do when it created the task. A Launch schedule, or a Heartbeat in another session, keeps running if you archive or delete the agent's session. A Heartbeat in the agent's own session still pauses when you archive that session. Deleting that session deletes the Heartbeat. When the agent could do less than the owner, the task says it runs with limited access, until the owner changes its prompt, a Launch schedule's project, its model or another run setting, its stop condition or its Wake check.

### Right panel and workspace

- Every right-side panel, including extension panels, now opens from one Right panel with a panel rail. Toggle it with `Cmd+Option+B` (`Ctrl+Alt+B`). Reorder, pin and maximize panels. Each session remembers which panel it had open.
- The Project Actions panel can run, stop and restart actions, and open an action's output in the bottom drawer.
- Project Actions always show the open session's project. Before, a slow settings write could show another project's actions and save a new action there.
- View PR and View MR in the Session Summary now work, and open the request inside OpenWaggle. GitHub Enterprise and self-hosted GitLab are supported. Settings > Connections > Source control shows each host's provider and accounts, and agents get a `source_control` tool to check and fix that setup. Commit, Push and Create PR/MR from the Session Summary also work now.
- Worktree sessions keep working after a macOS restart. Before, a restart could stop every worktree session with "This worktree no longer matches its saved preparation".
- A worktree created just before OpenWaggle stopped is recovered on the next run.
- Removing a worktree from Settings > Worktrees no longer asks for Delete anyway when no cleanup was configured for it.
- Settings > Worktrees shows how much space worktrees take, in every project, and sorts them into Safe to remove, Needs a decision and In use. One button frees every safe worktree after a single confirmation. A worktree whose sessions aren't archived yet offers Archive & remove, which archives the sessions it names and then removes the worktree. If the worktree has uncommitted changes, it offers Archive Sessions instead, which archives them and keeps the worktree. OpenWaggle offers neither while a run, a terminal or an action uses the worktree.
- Automatic cleanup in Settings > Worktrees is off unless you turn on Remove worktrees of archived Sessions automatically. It then removes a worktree once every session in it has been archived for 7, 14, 30, 60 or 90 days. The default is 30. It never removes a worktree with uncommitted changes, commits that are not on a remote, a lock, a failed cleanup or a Git state it can't read, or one you made by hand. It keeps every branch, but it deletes the files Git ignores in the worktree, such as `.env` and `node_modules`.
- Archiving a session still keeps its worktree. If you restore a session whose worktree was removed, OpenWaggle offers to recreate it from the kept branch or to continue in the current checkout.

### Pi, MCP and providers

- OpenWaggle runs on Pi 1.7.0.
- Sessions you started with the `pi` command line in a project's folder are listed with that project's sessions and get titles the same way. Before you continue one that `pi` used last, OpenWaggle asks whether to continue in OpenWaggle or keep running in `pi`. Pi extension commands show in the slash menu.
- MCP servers run through Pi's built-in MCP support. OpenWaggle reads `~/.pi/agent/mcp.json`, `~/.openwaggle/mcp.json`, and the project's `.mcp.json`, `.pi/mcp.json` and `.openwaggle/mcp.json`. Existing OpenWaggle MCP settings are migrated once, with a backup.
- MCP now works as it does in `pi`. Adding a project trusts the MCP servers its files configure. The Global MCP switch, the per-server trust step and the MCP sandbox are gone, so local servers run with your user's permissions. In Ask for Approval mode every MCP tool call still asks first. In YOLO mode, the default, they run without asking.
- After the upgrade, if you had set up MCP in OpenWaggle, the projects it already knew keep their old state: servers that connected before stay on, and the others start off. Where MCP was off, every server starts off. If you never set up MCP in OpenWaggle, and in projects you add later, servers start as their files say, including Pi's files and a repository's `.mcp.json`.
- Each server has an exposure that decides how the agent reaches its tools. Settings offers Codemode, which is the default, and Hidden; a file can also say Deferred. A file's Direct runs as Codemode, so its tools' descriptions are no longer sent with every message. Tools that open an MCP App stay declared, and a session where codemode cannot run keeps Direct. The file is not changed, so the `pi` command still offers those tools directly. The `mcp` and `mcp_run` tools are gone. Agent definitions that list them keep working.
- Codemode is on in every session. The agent can write a short script that calls several tools in one step, and only what the script prints reaches the model. Turn it off, or change prompt cache warming, in Settings > General > Agent tools.
- Virtual models that Pi extensions register can be turned on in Available Models and picked like any other model. After a reply, the model picker shows which real model answered.
- A stuck MCP server process is replaced instead of failing every run.
- MCP Apps load and size themselves to their content, instead of showing an empty box.
- For providers that accept system messages mid-conversation, a new message no longer changes the start of the prompt, so they reuse their prompt cache. On one self-hosted model, the first reply after a new message took under 4 seconds instead of 34 to 48.
- A tool error that carries an image no longer breaks a Claude session for good.
- Settings > Connections > Available Models has search, filters and a provider list.
- If the provider list fails to load, Settings > Connections shows the error with a Retry button.
- Pi renamed the Azure provider from `azure-openai-responses` to `azure`. OpenWaggle moves your saved Azure model choices, and each session's model, to the new name, and copies your Azure credential to it. Model settings you added under the old name in Pi's `models.json` need renaming by hand.
- Amazon Bedrock picks up access keys that a login tool such as saml2aws rewrites in `~/.aws/credentials` while OpenWaggle runs, without a restart.

### Settings and usage

- The new Usage & Cost view shows token use and spending across the Pi sessions on this machine, broken down by day, model and project. Open it from the chart button beside Settings at the bottom of the sidebar. When a session file has no recorded cost for a reply, the view estimates it from the prices in Pi's model catalog.
- Settings > Archived items can search titles and transcripts, filter by project, date and type, and restore many items at once, with Undo.
- The Browser, Shortcuts and Appearance tabs in Settings use the full width of Settings, like the other tabs.
- OpenWaggle has a light Appearance. Choose **System**, **Light** or **Dark** in Settings > Appearance. System follows your computer as it changes. A new install starts on System, and an install that already existed stays Dark until you choose otherwise.
- A Browser preview tab set to **System** shows OpenWaggle's Appearance, not your computer's. With OpenWaggle on Dark and your computer light, such a tab now shows pages dark. That includes an install that already existed, which stays on Dark. Set the tab to **Light** to see a page in light.

### Command line

- `openwaggle --help` lists every command, and a mistyped command suggests the right one instead of opening the app.
- `openwaggle run <prompt>` runs an agent and prints its reply in the terminal.
- `openwaggle status` shows whether the Session Host is running and what it is working on.
- `openwaggle host start` and `openwaggle host stop` start and stop the Session Host.
- `openwaggle <folder>` opens a folder as a project.
- `openwaggle mcp add` and `openwaggle mcp registry add` refuse `--exposure direct` with a usage error (exit code 2) and add nothing. Pass `--exposure codemode`, which is also the default.
- The CLI, agents and MCP clients can set a session's thinking level only when they create the session or start a run on an idle one. `hive follow-up`, `hive steer` and `hive replace` refuse `--thinking`, `--authorization` and `--yolo`, and `queue update-authorization` is gone.

### Reliability

- Sessions no longer fail with "This response couldn't be saved", lose their history when you quit during their first run, or hang until you restart OpenWaggle.
- After you switch branches in the sidebar, or retry with No summary, your next message goes to the branch on screen.
- Worker transcripts opened during a run show the whole run, and queued and steered messages show in the right order after a reconnect.
- Stop no longer fails with "Timed out waiting for the Local Session Host" when a session is replacing a Worker's run.
- Sending a message while a steered message waits for delivery no longer leaves the run stuck on Finishing.
- After an unclean quit, a banner offers Recover desktop tools. Before, terminals and browser previews stayed off until the database was edited by hand.
- Deleting a large session takes seconds instead of minutes, and sessions with very long transcripts can now be deleted. The "could not load durable Follow-ups" banner retries on its own.
- Opening a large session no longer closes the app's other connections to the Session Host.
- Retrying an `openwaggle access profiles create` or `rotate` command after restarting your Mac no longer fails with "The credential destination directory changed after installation".
- A slow or locked system keychain no longer freezes OpenWaggle while an MCP server connects, an MCP sign-in is saved, or an access profile's stored credential is read. The keychain is now read in the background.
- A commit or checkout that OpenWaggle stopped, because you cancelled it or it passed its time limit, no longer finishes anyway. Before, Git could complete it when the hook or filter it was waiting for was stopped first, for example a pre-commit hook written as `slow-check || true`.
- Fixed a rare hang while OpenWaggle prepared or checked an access profile's credential storage, or created the folder for an Agent definition or the `openwaggle` command. These steps go through a small helper process, and if OpenWaggle was busy as the helper started, it could miss the helper's signal that it was ready, so each waited for the other.

### Privacy

Released builds send anonymous usage statistics and error reports, starting at the first launch. Neither carries an identifier for you, your install or your sessions. Usage statistics never contain prompts, model output, code or file paths. Error reports drop every error message, and before they leave your machine they replace your home folder, temporary folders and IDs in stack traces. That scrubbing can miss some personal data, such as a name in an unusual path. Turn them off in Settings > General, or with `DO_NOT_TRACK=1` or `PI_TELEMETRY=0`. [Usage statistics and error reports](https://openwaggle.ai/docs/configuration/usage-statistics) lists every field.

### Known limitations

- System requirements: macOS 13.4, Windows 10 (x64) or Linux x64 with glibc 2.35. On macOS 12 through 13.3 OpenWaggle still opens and updates, but semantic Session search and voice input don't work there. The 1.0.0 beta builds for Linux needed glibc 2.38 for the terminal and Project Actions; 1.0.0 runs them on Ubuntu 22.04 and Debian 12.
- Windows installers are not signed yet. Windows SmartScreen shows a warning the first time you install.
- Linux AppImages are not signed.
- 0.x macOS builds were unsigned, and macOS installs an update only when it is signed by the same team as the running app. If you are still on a 0.x build, install 1.0.0 by hand once, from GitHub Releases or with the install script. Updates after that install from the app.
- On Linux, opening Session links from other apps needs the desktop entry that the install script writes. If you installed before Session links shipped, run the install script again.

## [1.0.0-beta.62] - 2027-01-02

### Features

- **chat:** collapse long user messages and display non-desktop sender chips ([#817](https://github.com/OpenWaggle/OpenWaggle/pull/817))

### Fixes

- **issues:** list the open projects' repositories and open issues of self-managed GitLab hosts ([#829](https://github.com/OpenWaggle/OpenWaggle/pull/829))

## [1.0.0-beta.61] - 2026-12-30

### Features

- **worktree:** add fast checkout, carry changes, upgraded picker, and background send ([#812](https://github.com/OpenWaggle/OpenWaggle/pull/812))
- **source-control:** clone non-project repository on Work on this ([#802](https://github.com/OpenWaggle/OpenWaggle/pull/802))
- **issues:** add Issues page with filters, saved views, detail and templates ([#801](https://github.com/OpenWaggle/OpenWaggle/pull/801))
- **source-control:** add issue tracker contract, drivers, links and agent tools ([#800](https://github.com/OpenWaggle/OpenWaggle/pull/800))
- **visualization:** add Visualization check, visualize_preview tool, and short skill with references ([#808](https://github.com/OpenWaggle/OpenWaggle/pull/808))
- **visualization:** keep visualizations on screen after errors and open them to the public web ([#806](https://github.com/OpenWaggle/OpenWaggle/pull/806))
- **source-control:** match projects by any configured remote ([#811](https://github.com/OpenWaggle/OpenWaggle/pull/811))
- **worktrees:** parallelize first-send launch, live checkout progress, background setup, and Variant A launch card ([#810](https://github.com/OpenWaggle/OpenWaggle/pull/810))
- **worktrees:** semantic branch naming, readable folders, custom directory, and worktree reuse ([#807](https://github.com/OpenWaggle/OpenWaggle/pull/807))
- **worktrees:** default to repo base branch, remote toggle, and parallel checkout ([#804](https://github.com/OpenWaggle/OpenWaggle/pull/804))
- **sidebar:** make the left sidebar draggable to resize, collapse, and adapt to narrow viewports ([#794](https://github.com/OpenWaggle/OpenWaggle/pull/794))
- **sidebar:** make 3-Zone idle card top strip signal-only ([#795](https://github.com/OpenWaggle/OpenWaggle/pull/795))
- **chat:** add developer-tool brand marks and direct favicon fallback ([#789](https://github.com/OpenWaggle/OpenWaggle/pull/789))

### Fixes

- **source-control:** resolve four source-control and redaction faults ([#797](https://github.com/OpenWaggle/OpenWaggle/pull/797))
- **hive:** answer worktrees_list in the query path the app uses ([#809](https://github.com/OpenWaggle/OpenWaggle/pull/809))
- **workspace-files:** resolve bare chat file mentions and speed up file opens ([#793](https://github.com/OpenWaggle/OpenWaggle/pull/793))

### Performance

- **pull-requests:** make Pull requests page instant with progressive caching and intent prefetch ([#803](https://github.com/OpenWaggle/OpenWaggle/pull/803))

## [1.0.0-beta.59] - 2026-12-28

### Features

- **chat:** add file-type icons and website favicons in conversations ([#787](https://github.com/OpenWaggle/OpenWaggle/pull/787))
- **tooling:** enforce renderer Tailwind token validity and Electron QA gate before pr:ready ([#785](https://github.com/OpenWaggle/OpenWaggle/pull/785))
- **renderer:** show list changes and switches at the click, and fix a replaced Waggle that hung ([#778](https://github.com/OpenWaggle/OpenWaggle/pull/778))
- **chat:** render structured JSON cards, fold tall prose, and preview attachment chips ([#780](https://github.com/OpenWaggle/OpenWaggle/pull/780))
- **sidebar:** redesign session rows with flush three-density cards ([#777](https://github.com/OpenWaggle/OpenWaggle/pull/777))
- **shell:** float the app's notices so none moves the layout ([#764](https://github.com/OpenWaggle/OpenWaggle/pull/764))
- **pull-requests:** show a request synced between GitHub and TanStack Source as one row ([#775](https://github.com/OpenWaggle/OpenWaggle/pull/775))
- **session-host:** restart a stale Session Host from the app ([#763](https://github.com/OpenWaggle/OpenWaggle/pull/763))
- **session-host:** name a stale Session Host after a macOS login ends, and restart it from the CLI ([#759](https://github.com/OpenWaggle/OpenWaggle/pull/759))
- **chat:** run single-line shell code blocks from replies in the terminal ([#774](https://github.com/OpenWaggle/OpenWaggle/pull/774))
- **sidebar:** archive and delete sessions at the click, and fix archives that stalled or failed ([#770](https://github.com/OpenWaggle/OpenWaggle/pull/770))
- **renderer:** show tooltips almost instantly, redesigned, with explanations ([#772](https://github.com/OpenWaggle/OpenWaggle/pull/772))
- **source-control:** add TanStack Source and GitLab to pull requests ([#766](https://github.com/OpenWaggle/OpenWaggle/pull/766))
- **extension-sdk:** let a Memory provider refuse a change with a reason people and the agent read ([#765](https://github.com/OpenWaggle/OpenWaggle/pull/765))
- **providers:** pause a Run on long provider waits, with Try again now and an automatic resume at the reset ([#758](https://github.com/OpenWaggle/OpenWaggle/pull/758))
- **source-control:** add the Pull requests page, with review, merge and Work on this ([#743](https://github.com/OpenWaggle/OpenWaggle/pull/743))
- **sidebar:** restore the State strip over listed rows only ([#745](https://github.com/OpenWaggle/OpenWaggle/pull/745))

### Fixes

- **cli-shim:** track mutation helper markers and exit from spawn ([#788](https://github.com/OpenWaggle/OpenWaggle/pull/788))
- **chat:** align user-message JSON card and attachment preview modal with design system ([#786](https://github.com/OpenWaggle/OpenWaggle/pull/786))
- **chat:** resolve persisted prompt-rail keys and retry remote jumps ([#782](https://github.com/OpenWaggle/OpenWaggle/pull/782))
- **source-control:** prevent non-GitHub host misdetection and add inline provider switch ([#781](https://github.com/OpenWaggle/OpenWaggle/pull/781))
- **deps:** weekly dependency updates 2026-12-28 ([#776](https://github.com/OpenWaggle/OpenWaggle/pull/776))
- **qa:** start bun run dev:debug on Windows ([#756](https://github.com/OpenWaggle/OpenWaggle/pull/756))
- **memory:** load a pinned vault page with its text, not only its title ([#755](https://github.com/OpenWaggle/OpenWaggle/pull/755))
- **release:** read the PR title of a squash commit with a generated merge subject ([#769](https://github.com/OpenWaggle/OpenWaggle/pull/769))
- **source-control:** require session revision 41 for the Pull requests page and put it first on existing installs ([#757](https://github.com/OpenWaggle/OpenWaggle/pull/757))
- **error-reporting:** name process exits in error reports and send their exit code ([#753](https://github.com/OpenWaggle/OpenWaggle/pull/753))
- **session-tree:** open the Session Tree of a long session, and stop one failed sidebar panel from blocking the others ([#752](https://github.com/OpenWaggle/OpenWaggle/pull/752))
- **git:** read a broken .git the same way under Git 2.53 and 2.56 ([#747](https://github.com/OpenWaggle/OpenWaggle/pull/747))
- **extensions:** stop an extension database migration from setting back a newer version another process applied ([#748](https://github.com/OpenWaggle/OpenWaggle/pull/748))

## [1.0.0-beta.58] - 2026-12-24

### Features

- **appearance:** choose System, Light or Dark in Settings, with new installs following the system ([#742](https://github.com/OpenWaggle/OpenWaggle/pull/742))
- **network:** send everything OpenWaggle sends through one Host-wide proxy ([#739](https://github.com/OpenWaggle/OpenWaggle/pull/739))
- **source-control:** attach pull requests to Sessions with a sidebar glyph, Summary rows, an inspector with tabs and # in the Composer ([#736](https://github.com/OpenWaggle/OpenWaggle/pull/736))
- **waggle:** ask other models from any message and mark a default lineup ([#737](https://github.com/OpenWaggle/OpenWaggle/pull/737))
- **waggle:** run Parallel Waggle from the CLI, MCP and agents, including from an existing Session ([#734](https://github.com/OpenWaggle/OpenWaggle/pull/734))
- **host:** update the standalone Linux Session Host with openwaggle update, rolling back a failed version ([#723](https://github.com/OpenWaggle/OpenWaggle/pull/723))
- **extension-sdk:** let extensions open note links in other apps and choose a folder ([#731](https://github.com/OpenWaggle/OpenWaggle/pull/731))
- **hive:** lock Session worktrees in Git and give agents safe worktree actions ([#726](https://github.com/OpenWaggle/OpenWaggle/pull/726))
- **waggle:** keep Sequential pairs and Parallel Waggle Lineups in one waggle.json per scope ([#732](https://github.com/OpenWaggle/OpenWaggle/pull/732))
- **chat:** draw Mermaid diagrams in agent replies ([#722](https://github.com/OpenWaggle/OpenWaggle/pull/722))
- **extensions:** let hidden QA run trusted.main extensions from named folders ([#721](https://github.com/OpenWaggle/OpenWaggle/pull/721))
- **source-control:** give the agent pull request tools, a Change request watch and the GitHub credential in its shell ([#717](https://github.com/OpenWaggle/OpenWaggle/pull/717))
- **waggle:** add Parallel Waggle, Fusion, and redesigned Waggle Mode page ([#687](https://github.com/OpenWaggle/OpenWaggle/pull/687))
- **host:** add standalone Linux server installer, setup, systemd service, and provider login ([#686](https://github.com/OpenWaggle/OpenWaggle/pull/686))
- **source-control:** read and write GitHub pull requests through GitHub's API ([#711](https://github.com/OpenWaggle/OpenWaggle/pull/711))
- **attachments:** allow copy-only files in project Sessions, enforce model limits, extract video keyframes, and add whole-chat drop zone ([#706](https://github.com/OpenWaggle/OpenWaggle/pull/706))
- **chat:** let people pick a thinking level when continuing from a usage-limit pause ([#698](https://github.com/OpenWaggle/OpenWaggle/pull/698))
- **sidebar:** replace the State strip with Done pips and stop Worker read notifications ([#696](https://github.com/OpenWaggle/OpenWaggle/pull/696))
- **extension-sdk:** let extensions add Memory providers that run alongside Comb ([#682](https://github.com/OpenWaggle/OpenWaggle/pull/682))
- **host:** build and attest the standalone Linux Session Host tarball ([#680](https://github.com/OpenWaggle/OpenWaggle/pull/680))
- **worktrees:** warm worktree inventory and Reclaimable space in the background ([#684](https://github.com/OpenWaggle/OpenWaggle/pull/684))
- **header:** streamline header with Git capsule and full diff counts ([#681](https://github.com/OpenWaggle/OpenWaggle/pull/681))
- add one-time GitHub star prompt after five prompts ([#683](https://github.com/OpenWaggle/OpenWaggle/pull/683))
- **hive:** support opt-in wake on worker reports and Hive panel pending reports tray ([#679](https://github.com/OpenWaggle/OpenWaggle/pull/679))
- **extensions:** browse and install extensions from npm, git, a zip or a folder, with no Trust step ([#675](https://github.com/OpenWaggle/OpenWaggle/pull/675))
- **host:** run the openwaggle command and the Session Host on Node without Electron ([#676](https://github.com/OpenWaggle/OpenWaggle/pull/676))
- **host:** run a headless browser on the Session Host ([#663](https://github.com/OpenWaggle/OpenWaggle/pull/663))
- **sidebar:** fold Projects and Chats from their headings ([#672](https://github.com/OpenWaggle/OpenWaggle/pull/672))

### Fixes

- **renderer:** stop a chunk group from blanking the window of every built app ([#741](https://github.com/OpenWaggle/OpenWaggle/pull/741))
- **host:** run openwaggle setup and uninstall's system commands by loading them with import(), not a lazy module ([#719](https://github.com/OpenWaggle/OpenWaggle/pull/719))
- **desktop:** start on Linux when XDG_CONFIG_HOME is relative, ignoring it as the standalone Host does ([#724](https://github.com/OpenWaggle/OpenWaggle/pull/724))
- **terminal:** confirm a closed terminal's exit under load, and fix two flaky tests ([#720](https://github.com/OpenWaggle/OpenWaggle/pull/720))
- **parallel-waggle:** show an Attempt's diff only once its worktree is ready, and say why it failed ([#725](https://github.com/OpenWaggle/OpenWaggle/pull/725))
- **deps:** move Pi to 1.11.0 and every dependency old enough to latest ([#710](https://github.com/OpenWaggle/OpenWaggle/pull/710))
- **installer:** retry downloads in a loop, because macOS 27.3's curl hides HTTP errors under --retry ([#699](https://github.com/OpenWaggle/OpenWaggle/pull/699))
- **session-host:** add stall attribution, bound outbound sends, and bound UI reads ([#705](https://github.com/OpenWaggle/OpenWaggle/pull/705))
- **session-host:** filter and resynchronize background Host event subscribers ([#703](https://github.com/OpenWaggle/OpenWaggle/pull/703))

### Performance

- lower the main startup and preload budgets with a lazy highlight.js core and fewer modules ([#693](https://github.com/OpenWaggle/OpenWaggle/pull/693))
- **check:** run only the unit tests a changed file names, and leave the rest to CI ([#708](https://github.com/OpenWaggle/OpenWaggle/pull/708))
- reclaim main and renderer budgets raised by #706, #703, and #705 ([#713](https://github.com/OpenWaggle/OpenWaggle/pull/713))

## [1.0.0-beta.57] - 2026-12-20

### Features

- show an active Run's progress and who stopped a Run ([#670](https://github.com/OpenWaggle/OpenWaggle/pull/670))
- **sidebar:** give each section its own scroll and move nine pages out of Settings ([#662](https://github.com/OpenWaggle/OpenWaggle/pull/662))
- **hive:** report a session's model and thinking level in read and status ([#669](https://github.com/OpenWaggle/OpenWaggle/pull/669))
- pause a Run stopped by a usage limit for the person to pick a model ([#666](https://github.com/OpenWaggle/OpenWaggle/pull/666))
- **providers:** show provider usage windows in the Session Summary ([#665](https://github.com/OpenWaggle/OpenWaggle/pull/665))
- **host:** run the Session Host on Node without Electron ([#640](https://github.com/OpenWaggle/OpenWaggle/pull/640))
- **hive-panel:** list only running Workers from the header's running count ([#653](https://github.com/OpenWaggle/OpenWaggle/pull/653))

### Fixes

- **voice:** download the voice model in the background on first launch ([#660](https://github.com/OpenWaggle/OpenWaggle/pull/660))
- **main:** finish Session deletion when its project folder is gone ([#643](https://github.com/OpenWaggle/OpenWaggle/pull/643))
- **browser-preview:** name the real reason when a preview action fails ([#655](https://github.com/OpenWaggle/OpenWaggle/pull/655))
- **mcp:** stop requiring MCP tool properties that have a default ([#656](https://github.com/OpenWaggle/OpenWaggle/pull/656))
- **shared:** tell provider usage limits apart from auth errors ([#642](https://github.com/OpenWaggle/OpenWaggle/pull/642))
- **project-actions:** say why a script outside the declared workspaces cannot run ([#658](https://github.com/OpenWaggle/OpenWaggle/pull/658))
- **pi:** honour provider rate-limit waits and share them across a Hive ([#657](https://github.com/OpenWaggle/OpenWaggle/pull/657))
- **hive:** name each action's accepted values in argument errors and the tool schema ([#652](https://github.com/OpenWaggle/OpenWaggle/pull/652))
- **voice:** transcribe in a chosen Voice language, defaulting to the system's ([#651](https://github.com/OpenWaggle/OpenWaggle/pull/651))
- generate Session titles with Sign in with ChatGPT ([#654](https://github.com/OpenWaggle/OpenWaggle/pull/654))

### Performance

- load plist and JSZip on first use and shrink the inlined mark ([#661](https://github.com/OpenWaggle/OpenWaggle/pull/661))

## [1.0.0-beta.56] - 2026-12-18

### Features

- **onboarding:** choose models and bring your setup in the welcome dialog, and keep a model on after skipping it ([59420b3](https://github.com/OpenWaggle/OpenWaggle/commit/59420b363b8760b6d3e739359419b3bef9fff751))
- **agent-definitions:** find other tools' agent definitions and translate them without widening ([618564a](https://github.com/OpenWaggle/OpenWaggle/commit/618564af3642db158f028afff14bb9a3b0cd1054))
- **providers:** report Pi's own default model of each signed-in provider ([2645271](https://github.com/OpenWaggle/OpenWaggle/commit/26452712a17f044dd5867a6eef3ecfa2c988e78d))
- **onboarding:** move the first-run setup into a dialog over the Welcome screen ([5ef3c2a](https://github.com/OpenWaggle/OpenWaggle/commit/5ef3c2a362f6d9e7a92003e3205296c7e75ef2e6))
- **onboarding:** add a first-run checklist to the Welcome screen ([a20625f](https://github.com/OpenWaggle/OpenWaggle/commit/a20625f2c73439aee97d127ab0f149294ef62956))
- **providers:** link each common provider to the page that makes its API keys ([b29e148](https://github.com/OpenWaggle/OpenWaggle/commit/b29e1486c4c4619406d75a11872a2e98ba79f676))
- **onboarding:** detect and connect a local Ollama and prepare a sample project ([773a279](https://github.com/OpenWaggle/OpenWaggle/commit/773a27986438eded37e703d481c9032602fd8c40))
- **memory:** only a person answers note approvals ([090a84a](https://github.com/OpenWaggle/OpenWaggle/commit/090a84a844da575fe1aac5726e9df7ed1049d2a4))
- **memory:** brain icons for Memory rows ([2fcb50f](https://github.com/OpenWaggle/OpenWaggle/commit/2fcb50f49458d73c0e12a01deb62d88ae4f8cba2))

### Fixes

- **perf:** classify a Session Host started as Node ([#647](https://github.com/OpenWaggle/OpenWaggle/pull/647))
- **pr:** print the pr:watch snapshot when its check notes cannot be read ([6f23d15](https://github.com/OpenWaggle/OpenWaggle/commit/6f23d15c40b4445a0a8883bd8a04a7355bdd4932))
- **pr:** show the notes finished checks leave on files in pr:watch ([067e579](https://github.com/OpenWaggle/OpenWaggle/commit/067e579be9b96387e47fe2bf415c221f4c617f61))
- **session-host:** name the welcome dialog's requests, not Memory, when an older Host lacks them ([fcf36ec](https://github.com/OpenWaggle/OpenWaggle/commit/fcf36ec4380a43548c6e3c65b9a3097b1e28adfb))
- **onboarding:** carry the first-run channels in Memory's revision 37, which main took first ([860e9ec](https://github.com/OpenWaggle/OpenWaggle/commit/860e9ec3111045504b12d79c560e7ec64e576731))
- **onboarding:** report a failed first-run chunk load and test the watcher's races ([a71de32](https://github.com/OpenWaggle/OpenWaggle/commit/a71de320fc784c05240338fcf77dc0c6a08f6e2f))
- **agents:** read an unknown Codex sandbox as read-only and drop the deny-list note for a read-only agent ([3f0a3a9](https://github.com/OpenWaggle/OpenWaggle/commit/3f0a3a9bba17dad1268b3c24d6f12f8a7b4b1ea1))
- **onboarding:** share one enabled-models write queue, retry a failed default probe, say Recommended ([bdba060](https://github.com/OpenWaggle/OpenWaggle/commit/bdba06074443d253333f868422ba236ee73d7d68))
- **agents:** read a Codex read-only sandbox as read-only and keep bundled web tools on import ([6c50bbd](https://github.com/OpenWaggle/OpenWaggle/commit/6c50bbdc92c02cfb471bf6da7f57e1ae598e4352))
- **onboarding:** move the first-run dialog's Host channels to Local Session revision 37 ([a912d8a](https://github.com/OpenWaggle/OpenWaggle/commit/a912d8ab4c4b42aa8c82b9a59932c14c7e63a213))
- **onboarding:** open the first-run dialog on its page only after the provider catalog loads ([a19e93c](https://github.com/OpenWaggle/OpenWaggle/commit/a19e93c31cfa1222a1495514348e825c13f1173b))
- **onboarding:** reread the model list only after Ollama was added ([12b7864](https://github.com/OpenWaggle/OpenWaggle/commit/12b786409cdb49b69a0e6f53f3ad79739928f63f))
- **onboarding:** say what to check when Pi already has an Ollama entry it cannot use ([0a0ab10](https://github.com/OpenWaggle/OpenWaggle/commit/0a0ab10cb6657ef3011a1c640cf876c852ea29bd))
- **onboarding:** answer the first-run channels in the Session Host, where the work lives ([c220fc6](https://github.com/OpenWaggle/OpenWaggle/commit/c220fc671763fa2319e595a5b29ed8bc14db2bf5))
- **onboarding:** keep models.json's permissions and link, and retry a failed first model write ([bdf5c87](https://github.com/OpenWaggle/OpenWaggle/commit/bdf5c87f1cfe8c92c5a05838699200ac7a8d27ee))
- **memory:** forget a stale Undo record only on Undo or Restore ([5924c9e](https://github.com/OpenWaggle/OpenWaggle/commit/5924c9e933bcb6f2daa0bb5904f1cdf9d7133bee))
- **memory:** keep a stopped Undo when Restore arrives ([eba69bb](https://github.com/OpenWaggle/OpenWaggle/commit/eba69bb096abb249400fe11a17f91d726420206e))
- **memory:** only resume an Undo the Host saw stop ([5cdd282](https://github.com/OpenWaggle/OpenWaggle/commit/5cdd28206a70e360aa3dc88af545bb04e8f620f9))
- **memory:** scrub only changed note text ([f836df8](https://github.com/OpenWaggle/OpenWaggle/commit/f836df86c997894e6a5c840c4be211888b0691a1))
- **memory:** report partial note restores ([52d6122](https://github.com/OpenWaggle/OpenWaggle/commit/52d61220921911848abcd95483c71bbe5c1a16da))
- **memory:** recheck the notes a change acts on after approval ([8962a80](https://github.com/OpenWaggle/OpenWaggle/commit/8962a80a414a57074e1bc7755530426b52089a13))
- **memory:** recheck the limit after approval, show details, skip custom-row parsing ([4a41928](https://github.com/OpenWaggle/OpenWaggle/commit/4a419284cada6ad80f0445319552597b2675c528))
- **memory:** read a hand-edited note as one line ([341b81b](https://github.com/OpenWaggle/OpenWaggle/commit/341b81b1dded8b46a5679dc507c684f330f18b99))
- **memory:** harden seen-notes reads, the opening and note reverts ([c98a253](https://github.com/OpenWaggle/OpenWaggle/commit/c98a2535c340c7f1589015ac58ba5a95f8bd1060))
- **memory:** move Memory's Local Session surface to revision 37 ([91b173c](https://github.com/OpenWaggle/OpenWaggle/commit/91b173c20a2423d3c254a143f9be6087fcfd8bec))
- **memory:** read a corrected note as from old to new ([08153c0](https://github.com/OpenWaggle/OpenWaggle/commit/08153c07d5467c52bf1705f3fc035815afd98723))
- **memory:** say any outside content makes a save wait ([dd759d4](https://github.com/OpenWaggle/OpenWaggle/commit/dd759d46389f65bfe1c877f3d7423e051b8caffc))
- **memory:** show the notes folder under ~ in Settings > Memory ([9dd913b](https://github.com/OpenWaggle/OpenWaggle/commit/9dd913bd21ec689a6a9e6fc9c993fb8ecc704fab))
- **memory:** hide project notes controls until project notes ship ([b6b62b1](https://github.com/OpenWaggle/OpenWaggle/commit/b6b62b1325751d2f63f600b57d67f27194c623fa))
- **session-host:** release a credential helper whose ready output already arrived ([3f3fa71](https://github.com/OpenWaggle/OpenWaggle/commit/3f3fa716792827d598d041c10c1e0343cc2e0f87))
- **git:** signal Git before the processes it started when stopping it ([6b05509](https://github.com/OpenWaggle/OpenWaggle/commit/6b05509c507d3aed52b3417dc92c99b2810fd220))
- **composer:** show attachment progress and return the caret to the composer ([#630](https://github.com/OpenWaggle/OpenWaggle/pull/630))
- **deps:** move Pi to 1.10.0 and every free dependency to latest ([#617](https://github.com/OpenWaggle/OpenWaggle/pull/617))

### Performance

- **onboarding:** load the automatic-models rule with the dialog, behind a cheap first-load check ([dfe734a](https://github.com/OpenWaggle/OpenWaggle/commit/dfe734a5a351543d3b5d70c8b2bb9a8548962441))
- **onboarding:** keep the welcome dialog's modules out of the first load ([2f4227d](https://github.com/OpenWaggle/OpenWaggle/commit/2f4227d0ce933de861ff46adf40b8393317a3b1c))
- **onboarding:** load the first-run checklist only while the first run lasts ([1c6dcdd](https://github.com/OpenWaggle/OpenWaggle/commit/1c6dcdd4a1bbb1f7e7c22ea7f1d4eb763ef565ac))
- **memory:** record Memory usage statistics once a day ([d23428b](https://github.com/OpenWaggle/OpenWaggle/commit/d23428b2f3ef87456467c9127307f0296bec4a05))

## [1.0.0-beta.55] - 2026-12-15

### Features

- **settings:** default new installs to Ask for Approval ([#623](https://github.com/OpenWaggle/OpenWaggle/pull/623))
- **website:** send Download to the right installer and open the README with the Hive loop ([#620](https://github.com/OpenWaggle/OpenWaggle/pull/620))
- **chat:** show when each prompt and reply was sent ([#614](https://github.com/OpenWaggle/OpenWaggle/pull/614))
- **pop-out:** move a Session into its own always-on-top window ([#611](https://github.com/OpenWaggle/OpenWaggle/pull/611))

### Fixes

- **session-host:** stop Host memory growing with every image a Session's tools read ([#625](https://github.com/OpenWaggle/OpenWaggle/pull/625))
- **windows:** start with a scratch home, keep bash backslashes, and resolve npx MCP launches ([#621](https://github.com/OpenWaggle/OpenWaggle/pull/621))
- **hive:** tell the parent about every Worker run outcome and unstick Workers that asked for help ([#618](https://github.com/OpenWaggle/OpenWaggle/pull/618))
- **git:** make the Changes panel, Workspace handoff and worktree removal safe with submodules and a person's own Git ([#610](https://github.com/OpenWaggle/OpenWaggle/pull/610))

## [1.0.0-beta.54] - 2026-12-10

### Features

- **session-host:** the Session Host owns git, files, terminals and sign-in ([#599](https://github.com/OpenWaggle/OpenWaggle/pull/599))
- **stats:** measure campaigns with weekly totals, install script counts and a heard-from question ([#609](https://github.com/OpenWaggle/OpenWaggle/pull/609))

### Fixes

- **chat:** make the Files popover in a Chat clickable and accept hive attachment lists sent as JSON text ([#608](https://github.com/OpenWaggle/OpenWaggle/pull/608))
- **main:** stop the Session Host showing a second Dock icon and blocking reopen on macOS ([#606](https://github.com/OpenWaggle/OpenWaggle/pull/606))

## [1.0.0-beta.53] - 2026-12-08

### Features

- **chat:** quote part of an agent reply in the composer ([#593](https://github.com/OpenWaggle/OpenWaggle/pull/593))
- install OpenWaggle on macOS with Homebrew ([#594](https://github.com/OpenWaggle/OpenWaggle/pull/594))

### Fixes

- **hive:** let agents switch a Session's model from start and message ([#601](https://github.com/OpenWaggle/OpenWaggle/pull/601))
- **main:** play notification sounds and focus the main window while a browser picture-in-picture window or popup is open ([#600](https://github.com/OpenWaggle/OpenWaggle/pull/600))

## [1.0.0-beta.52] - 2026-12-06

### Features

- **chat:** add chats with no project and built-in web search ([#580](https://github.com/OpenWaggle/OpenWaggle/pull/580))
- **chat:** add a prompt rail to jump between your messages in a session ([#578](https://github.com/OpenWaggle/OpenWaggle/pull/578))

### Fixes

- **hive:** wake the Queen for an accepted worker's reports and let its heartbeat report outcomes ([#576](https://github.com/OpenWaggle/OpenWaggle/pull/576))
- **chat:** show a running compaction in a long Session's windowed transcript ([#574](https://github.com/OpenWaggle/OpenWaggle/pull/574))
- **renderer:** copy and paste through the desktop clipboard bridge ([#573](https://github.com/OpenWaggle/OpenWaggle/pull/573))
- **pi:** store only project Pi settings that differ from .pi/settings.json ([#569](https://github.com/OpenWaggle/OpenWaggle/pull/569))

### Performance

- **main:** load undici, the MCP, Anthropic and AWS SDKs and Pi's terminal UI on first use ([#589](https://github.com/OpenWaggle/OpenWaggle/pull/589))
- **main:** load the OpenAI and Google SDKs and highlight.js languages on first use ([#588](https://github.com/OpenWaggle/OpenWaggle/pull/588))

## [1.0.0-beta.51] - 2026-12-02

### Features

- **providers:** add Amazon Ergo 1.0 to the Amazon Bedrock models ([#566](https://github.com/OpenWaggle/OpenWaggle/pull/566))
- **models:** deliberate default model per project, personal or shared ([#548](https://github.com/OpenWaggle/OpenWaggle/pull/548))

### Fixes

- **hive:** archiving or deleting a Queen takes her whole Hive ([#563](https://github.com/OpenWaggle/OpenWaggle/pull/563))
- run no JavaScript from strings and track only TypeScript sources ([#559](https://github.com/OpenWaggle/OpenWaggle/pull/559))
- **attachments:** read text from images in the packaged app ([#537](https://github.com/OpenWaggle/OpenWaggle/pull/537))
- **renderer:** bound the Session prefetches and let only an open take them ([#555](https://github.com/OpenWaggle/OpenWaggle/pull/555))
- **renderer:** open remembered right panels in the session switch, with their own reasons ([#554](https://github.com/OpenWaggle/OpenWaggle/pull/554))
- **models:** tidy default-model edge cases from the #548 review ([#558](https://github.com/OpenWaggle/OpenWaggle/pull/558))
- **hive:** keep a large Hive's panel through a Host resync and prefetch members in their own project ([#552](https://github.com/OpenWaggle/OpenWaggle/pull/552))
- **source-control:** scope the remembered change request and report failed fork lookups as unknown ([#550](https://github.com/OpenWaggle/OpenWaggle/pull/550))
- **diff-panel:** quote the patch on screen, keep diffs settled across a thread key change, and bound the remembered diffs ([#551](https://github.com/OpenWaggle/OpenWaggle/pull/551))
- stop flashing on Session switch and panel refresh, and keep each Session's panel and focus ([#538](https://github.com/OpenWaggle/OpenWaggle/pull/538))

## [1.0.0-beta.50] - 2026-11-30

### Fixes

- retry provider responses damaged in transit and include the Session Host log in bug reports ([#534](https://github.com/OpenWaggle/OpenWaggle/pull/534))

## [1.0.0-beta.49] - 2026-11-30

### Features

- **sidebar:** show update status as a sidebar footer button and make toasts opaque ([#531](https://github.com/OpenWaggle/OpenWaggle/pull/531))

## [1.0.0-beta.48] - 2026-11-30

### Fixes

- **deps:** upgrade to Electron 45, Effect 4, Pi 1.7 and every dependency's latest release ([#520](https://github.com/OpenWaggle/OpenWaggle/pull/520))
- **project-actions:** show Workspace setup in the panel and read worktree actions from the main checkout ([#524](https://github.com/OpenWaggle/OpenWaggle/pull/524))

## [1.0.0-beta.47] - 2026-11-28

### Features

- **sidebar:** choose the sort order for projects and sessions ([#518](https://github.com/OpenWaggle/OpenWaggle/pull/518))

### Fixes

- **providers:** hold existing sessions to provider restrictions and stop the only switch blocking everything ([#517](https://github.com/OpenWaggle/OpenWaggle/pull/517))
- **sidebar:** sort projects A->Z when the name sort is selected ([#516](https://github.com/OpenWaggle/OpenWaggle/pull/516))
- **composer:** keep long queued messages from taking over the chat ([#514](https://github.com/OpenWaggle/OpenWaggle/pull/514))
- **session-host:** stop the nightly canaries failing on Windows file locks, model downloads and macOS capacity ([#513](https://github.com/OpenWaggle/OpenWaggle/pull/513))

## [1.0.0-beta.46] - 2026-11-21

### Fixes

- **pi:** upgrade Pi runtime to 1.6.0 ([#508](https://github.com/OpenWaggle/OpenWaggle/pull/508))
- **linux:** pass the display backend switches through to the Session Host ([#500](https://github.com/OpenWaggle/OpenWaggle/pull/500))

## [1.0.0-beta.45] - 2026-11-19

### Features

- **providers:** restrict which providers a project's sessions may use ([#503](https://github.com/OpenWaggle/OpenWaggle/pull/503))

## [1.0.0-beta.44] - 2026-11-18

### Features

- **release:** write each release's changelog in its release PR and publish it at /changelog ([#488](https://github.com/OpenWaggle/OpenWaggle/pull/488))

### Fixes

- **composer:** rank exact skill matches first in the slash menu ([#502](https://github.com/OpenWaggle/OpenWaggle/pull/502))
- **attachments:** prepare a pasted image through the Session Host so it sends ([#495](https://github.com/OpenWaggle/OpenWaggle/pull/495))
- **sessions:** fork a Session worktree from the picked base ref ([#489](https://github.com/OpenWaggle/OpenWaggle/pull/489))
- **composer:** send skill references as Pi's /skill: command ([#487](https://github.com/OpenWaggle/OpenWaggle/pull/487))

## [1.0.0-beta.43] - 2026-11-17

### Features

- **attachments:** accept pasted screenshots and HEIC photos ([#481](https://github.com/OpenWaggle/OpenWaggle/pull/481))

### Fixes

- **sessions:** poll past a Host that disconnects mid-handshake instead of failing startup ([#485](https://github.com/OpenWaggle/OpenWaggle/pull/485))
- **hive:** wake the parent when a Worker answers new work sent after acceptance ([#483](https://github.com/OpenWaggle/OpenWaggle/pull/483))
- **deps:** write root overrides so npm and npx work again ([#478](https://github.com/OpenWaggle/OpenWaggle/pull/478))
- **license:** open the project to contributions with a GPL-3.0 app, MIT packages, CLA, trademark notice, and issue forms ([#471](https://github.com/OpenWaggle/OpenWaggle/pull/471))
- **qa:** wait for the Session Host's process to exit before removing a QA profile ([#472](https://github.com/OpenWaggle/OpenWaggle/pull/472))

## [1.0.0-beta.42] - 2026-11-16

### Breaking changes

- **extension-sdk:** publish types and result helpers with an Effect-free runtime ([#461](https://github.com/OpenWaggle/OpenWaggle/pull/461))

### Fixes

- **session-search:** wait for the model download in a required-fresh search ([#469](https://github.com/OpenWaggle/OpenWaggle/pull/469))
- **chat:** show a Run whose start a resync lost instead of a blank chat ([#457](https://github.com/OpenWaggle/OpenWaggle/pull/457))
- update MAX_INITIAL_RENDERER_GRAPH_BYTES to reflect accurate measurement ([5d8db4f](https://github.com/OpenWaggle/OpenWaggle/commit/5d8db4f0fafcb45b27586b0062c395e5976e178e))
- **hive:** start the Worker's Run when its parent requests a revision ([#456](https://github.com/OpenWaggle/OpenWaggle/pull/456))
- build and test with Bun and enforce the strictest type, lint and test checks ([#453](https://github.com/OpenWaggle/OpenWaggle/pull/453))
- **schedules:** give older and agent-created Sessions their schedule actions ([#455](https://github.com/OpenWaggle/OpenWaggle/pull/455))

### Performance

- ship a smaller Electron app that starts faster on Windows and uses less memory ([#450](https://github.com/OpenWaggle/OpenWaggle/pull/450))

## [1.0.0-beta.39] - 2026-11-13

### Fixes

- **windows:** start the Session Host under Avast and report its startup failures ([#447](https://github.com/OpenWaggle/OpenWaggle/pull/447))

## [1.0.0-beta.38] - 2026-11-10

### Breaking changes

- **cli:** settle the machine-output contract before 1.0.0 ([#432](https://github.com/OpenWaggle/OpenWaggle/pull/432))
- **cli:** replace inline-JSON flags with ordinary flags before 1.0.0 ([#429](https://github.com/OpenWaggle/OpenWaggle/pull/429))

### Features

- **hive:** show running Workers on parents' rows, header and rail ([#438](https://github.com/OpenWaggle/OpenWaggle/pull/438))

### Fixes

- **sessions:** count and limit agents' Runs in the person's Sessions ([#440](https://github.com/OpenWaggle/OpenWaggle/pull/440))
- **renderer:** settle void-fired Settings writes instead of floating their rejections ([#441](https://github.com/OpenWaggle/OpenWaggle/pull/441))
- **session-summary:** show the Session Summary by default ([#439](https://github.com/OpenWaggle/OpenWaggle/pull/439))
- **hive:** archive a Session that archives itself after its Run ends ([#431](https://github.com/OpenWaggle/OpenWaggle/pull/431))
- **schedules:** keep an agent-created Heartbeat's limits when the owner edits unrelated fields ([#435](https://github.com/OpenWaggle/OpenWaggle/pull/435))
- **cli:** address review findings on the ordinary CLI flags ([#433](https://github.com/OpenWaggle/OpenWaggle/pull/433))
- **installer:** refuse downgrades, keep the saved channel, and install from openwaggle.ai/install ([#427](https://github.com/OpenWaggle/OpenWaggle/pull/427))
- **release:** harden the RC and Stable release path before rc.1 ([#428](https://github.com/OpenWaggle/OpenWaggle/pull/428))
- **sessions:** never let busy Workers refuse the person's messages ([#434](https://github.com/OpenWaggle/OpenWaggle/pull/434))
- **chat:** roll elapsed timers over into hours ([#436](https://github.com/OpenWaggle/OpenWaggle/pull/436))
- **docs:** bring the Agent-definition schema and CLI docs up to date before rc.1 ([#426](https://github.com/OpenWaggle/OpenWaggle/pull/426))

## [1.0.0-beta.37] - 2026-11-08

### Fixes

- **release:** rebuild macOS when stapling loses its connection to Apple ([#423](https://github.com/OpenWaggle/OpenWaggle/pull/423))

## [1.0.0-beta.36] - 2026-11-08

### Features

- **notifications:** desktop notifications for Sessions that need you or are ready to read ([#417](https://github.com/OpenWaggle/OpenWaggle/pull/417))
- **hive:** offer Agent definitions to spawning agents and show them in the Hive panel ([#405](https://github.com/OpenWaggle/OpenWaggle/pull/405))

### Fixes

- **release:** build macOS on the supported macos-15 runner ([#421](https://github.com/OpenWaggle/OpenWaggle/pull/421))
- **hive:** apply review fixes to the idle-parent wake ([#418](https://github.com/OpenWaggle/OpenWaggle/pull/418))
- **hive:** wake an idle Queen when its Workers report, and report explicit submissions ([#416](https://github.com/OpenWaggle/OpenWaggle/pull/416))
- **command-palette:** keep keyboard focus in the search field when the palette opens ([#415](https://github.com/OpenWaggle/OpenWaggle/pull/415))
- **packages:** add the pending 0.2 package docs and catch missing release docs on pull requests ([#410](https://github.com/OpenWaggle/OpenWaggle/pull/410))
- estimate Usage & Cost from Pi's model catalog, and rewrite the user docs as plain-English guides and reference pages ([#408](https://github.com/OpenWaggle/OpenWaggle/pull/408))
- **sessions:** settle a failed targeted catalog refresh instead of floating its rejection ([#407](https://github.com/OpenWaggle/OpenWaggle/pull/407))
- show home-relative paths and illustrate the user docs with screenshots, diagrams, and schemas ([#406](https://github.com/OpenWaggle/OpenWaggle/pull/406))
- **settings:** let every Settings section fill the available width ([#403](https://github.com/OpenWaggle/OpenWaggle/pull/403))

## [1.0.0-beta.32] - 2026-11-03

### Features

- **error-reporting:** attribute renderer IPC rejections by API method in reports ([#401](https://github.com/OpenWaggle/OpenWaggle/pull/401))

## [1.0.0-beta.31] - 2026-11-02

### Fixes

- **schedules:** keep agent-created tasks running after their Session is deleted ([#400](https://github.com/OpenWaggle/OpenWaggle/pull/400))
- **bedrock:** pick up AWS keys rotated in the shared credentials file ([#398](https://github.com/OpenWaggle/OpenWaggle/pull/398))
- **hive:** let the hive tool search archived Sessions ([#397](https://github.com/OpenWaggle/OpenWaggle/pull/397))

## [1.0.0-beta.30] - 2026-10-29

### Features

- **settings:** redesign Settings > Worktrees and add Automatic worktree removal ([#396](https://github.com/OpenWaggle/OpenWaggle/pull/396))

### Fixes

- **session-search:** end the embedding child with SIGKILL so macOS stops reporting a crash ([#395](https://github.com/OpenWaggle/OpenWaggle/pull/395))
- **chat:** show a long pasted prompt once, with its attachment ([#393](https://github.com/OpenWaggle/OpenWaggle/pull/393))

## [1.0.0-beta.29] - 2026-10-28

### Performance

- start faster, use less memory, and send agents less context before v1 ([#391](https://github.com/OpenWaggle/OpenWaggle/pull/391))

## [1.0.0-beta.28] - 2026-10-27

### Breaking changes

- **scheduled-tasks:** gate Heartbeats with a Wake check, require a way to finish, auto-pause idle runs ([#389](https://github.com/OpenWaggle/OpenWaggle/pull/389))

## [1.0.0-beta.27] - 2026-10-27

### Fixes

- **terminal:** never answer terminal queries replayed on reattach ([#386](https://github.com/OpenWaggle/OpenWaggle/pull/386))

## [1.0.0-beta.26] - 2026-10-27

### Breaking changes

- **cli:** authenticate mcp serve profiles and make CLI errors typed and consistent ([#363](https://github.com/OpenWaggle/OpenWaggle/pull/363))
- **hive:** show a Queen all its Workers by default, fix Worker cleanup and tool ergonomics ([#364](https://github.com/OpenWaggle/OpenWaggle/pull/364))

### Fixes

- **website:** regenerate the screenshots from a capture script that runs against the current app ([#384](https://github.com/OpenWaggle/OpenWaggle/pull/384))
- **session-summary:** make the whole Hive row open the Hive panel ([#383](https://github.com/OpenWaggle/OpenWaggle/pull/383))
- **hive:** group Workers by who acts next and show Needs you only for what you must unblock ([#381](https://github.com/OpenWaggle/OpenWaggle/pull/381))
- **qa:** isolate hidden Electron QA and fail test files that leak temp dirs ([#368](https://github.com/OpenWaggle/OpenWaggle/pull/368))
- **session-host:** open OpenWaggle's SQLite files with one SQLite library ([#374](https://github.com/OpenWaggle/OpenWaggle/pull/374))
- **website:** serve a real 404 page, redirect /install.sh, derive the stage badge ([#367](https://github.com/OpenWaggle/OpenWaggle/pull/367))
- **hive:** resynchronize wait internally instead of returning resync_required ([#373](https://github.com/OpenWaggle/OpenWaggle/pull/373))
- **renderer:** open only readable resources, name Hive counts and states, and polish a11y and usage views ([#369](https://github.com/OpenWaggle/OpenWaggle/pull/369))
- **composer:** drag the whole queued message, with a placeholder and a drop line ([#379](https://github.com/OpenWaggle/OpenWaggle/pull/379))
- **scheduled-tasks:** show run trigger, UTC offset and jitter on every surface ([#365](https://github.com/OpenWaggle/OpenWaggle/pull/365))
- **session-host:** stop Run settlement stalls and report provider failures ([#366](https://github.com/OpenWaggle/OpenWaggle/pull/366))
- **git:** keep the Summary Git row for worktree branches and guard worktree removal ([#362](https://github.com/OpenWaggle/OpenWaggle/pull/362))
- **updater:** default installs to Beta, scope the macOS quit, keep --check read-only ([#360](https://github.com/OpenWaggle/OpenWaggle/pull/360))
- **release:** build Linux for glibc 2.35 and state the v1 platform minimums ([#361](https://github.com/OpenWaggle/OpenWaggle/pull/361))
- **renderer:** catch unhandled fire-and-forget IPC rejections in the GUI process ([#375](https://github.com/OpenWaggle/OpenWaggle/pull/375))

## [1.0.0-beta.25] - 2026-10-25

### Breaking changes

- **hive:** rename the sessions tool, CLI and MCP tool to hive ([#348](https://github.com/OpenWaggle/OpenWaggle/pull/348))

### Fixes

- **project-actions:** recover a worktree created just before the app stopped ([#343](https://github.com/OpenWaggle/OpenWaggle/pull/343))
- **project-actions:** remove worktrees without cleanup without asking for Delete anyway ([#342](https://github.com/OpenWaggle/OpenWaggle/pull/342))
- **session-host:** keep credential receipts valid across macOS reboots ([#341](https://github.com/OpenWaggle/OpenWaggle/pull/341))

## [1.0.0-beta.24] - 2026-10-24

### Fixes

- finish the Waggle package migration, retry failed provider catalogs, and pin dependencies ([#339](https://github.com/OpenWaggle/OpenWaggle/pull/339))

## [1.0.0-beta.23] - 2026-10-23

### Features

- **scheduled-tasks:** Heartbeats and Launch schedules run by the Session Host ([#335](https://github.com/OpenWaggle/OpenWaggle/pull/335))

### Fixes

- **sessions:** stop a full Host send budget from closing unrelated connections ([#338](https://github.com/OpenWaggle/OpenWaggle/pull/338))
- **pi:** upgrade Pi to 1.4.0 so error tool results with images stop breaking Claude sessions ([#336](https://github.com/OpenWaggle/OpenWaggle/pull/336))

## [1.0.0-beta.22] - 2026-10-22

### Features

- **sessions:** copy and open Session links ([#333](https://github.com/OpenWaggle/OpenWaggle/pull/333))

### Fixes

- **project-actions:** keep worktrees runnable when macOS renumbers the volume ([#329](https://github.com/OpenWaggle/OpenWaggle/pull/329))

## [1.0.0-beta.21] - 2026-10-19

### Features

- **settings:** search, filter, and bulk-restore archived items ([#325](https://github.com/OpenWaggle/OpenWaggle/pull/325))
- **chat:** fork from turn replies and fix desktop fork and clone ([#323](https://github.com/OpenWaggle/OpenWaggle/pull/323))

### Fixes

- **chat:** keep interaction cards inside the transcript column ([#328](https://github.com/OpenWaggle/OpenWaggle/pull/328))
- **sessions:** queue messages while a steered Follow-up waits for delivery ([#324](https://github.com/OpenWaggle/OpenWaggle/pull/324))
- **chat:** show extension status and offer Stop while a Run is finishing ([#326](https://github.com/OpenWaggle/OpenWaggle/pull/326))

## [1.0.0-beta.20] - 2026-10-16

### Features

- **pi:** title discovered Pi sessions and ask before continuing one pi used last ([#321](https://github.com/OpenWaggle/OpenWaggle/pull/321))

## [1.0.0-beta.19] - 2026-10-16

### Fixes

- **agents:** let agents discover and read the installed OpenWaggle docs ([#319](https://github.com/OpenWaggle/OpenWaggle/pull/319))

## [1.0.0-beta.18] - 2026-10-16

### Features

- **chat:** show a kind icon on every tool row and name the Worker each Hive row acts on ([#317](https://github.com/OpenWaggle/OpenWaggle/pull/317))

### Fixes

- **mcp-apps:** load MCP Apps from what their server declares and size them to their data ([#318](https://github.com/OpenWaggle/OpenWaggle/pull/318))
- **mcp:** point MCP guidance at Settings and replace stuck server processes ([#316](https://github.com/OpenWaggle/OpenWaggle/pull/316))
- **chat:** keep typed and pasted line breaks in user messages ([#314](https://github.com/OpenWaggle/OpenWaggle/pull/314))
- **usage:** give Usage & Cost a way back and a compact sidebar entry ([#313](https://github.com/OpenWaggle/OpenWaggle/pull/313))

## [1.0.0-beta.17] - 2026-10-15

### Features

- **usage:** add the Usage & Cost view for Pi session spending ([#312](https://github.com/OpenWaggle/OpenWaggle/pull/312))

### Fixes

- **stats:** keep the usage snapshot when npm or traffic reads fail ([#310](https://github.com/OpenWaggle/OpenWaggle/pull/310))

## [1.0.0-beta.16] - 2026-10-14

### Features

- **settings:** search and filter Available Models, and fix Sign in with ChatGPT ([#305](https://github.com/OpenWaggle/OpenWaggle/pull/305))

### Fixes

- **sessions:** decode nested tool calls in active Run snapshots ([#308](https://github.com/OpenWaggle/OpenWaggle/pull/308))
- **visualization:** render, retain selection state, and open session images ([#306](https://github.com/OpenWaggle/OpenWaggle/pull/306))

## [1.0.0-beta.15] - 2026-10-14

### Fixes

- **mcp:** stop notifying that MCP servers are still connecting ([#304](https://github.com/OpenWaggle/OpenWaggle/pull/304))

## [1.0.0-beta.14] - 2026-10-13

### Features

- **renderer:** move Hive Workers into a dedicated Hive panel (ADR 0051) ([#300](https://github.com/OpenWaggle/OpenWaggle/pull/300))
- **pi:** upgrade to Pi 1.2.0 and make OpenWaggle the GUI for the Pi ecosystem ([#303](https://github.com/OpenWaggle/OpenWaggle/pull/303))

### Fixes

- **sessions:** stop Session Host stalls that hid the Follow-up queue ([#301](https://github.com/OpenWaggle/OpenWaggle/pull/301))

## [1.0.0-beta.13] - 2026-10-13

### Fixes

- **sessions:** stop Session Host writes to dead clients from raising unhandled rejections ([#298](https://github.com/OpenWaggle/OpenWaggle/pull/298))

## [1.0.0-beta.12] - 2026-10-11

### Features

- **chat:** show the file diff when an edit row expands ([#294](https://github.com/OpenWaggle/OpenWaggle/pull/294))
- **source-control:** open PRs/MRs in the inspector and support enterprise GitHub and self-hosted GitLab ([#288](https://github.com/OpenWaggle/OpenWaggle/pull/288))

### Fixes

- **sidebar:** keep session rows from rendering behind section titles ([#295](https://github.com/OpenWaggle/OpenWaggle/pull/295))
- **resources:** capture and surface the evidence images agents embed ([#297](https://github.com/OpenWaggle/OpenWaggle/pull/297))
- **pi:** keep the leading prompt stable across Runs ([#296](https://github.com/OpenWaggle/OpenWaggle/pull/296))
- **actions:** keep Project Actions in the open Session's project ([#293](https://github.com/OpenWaggle/OpenWaggle/pull/293))
- **sessions:** stop losing replies and chat history, and keep Sessions live across Host stalls ([#282](https://github.com/OpenWaggle/OpenWaggle/pull/282))

## [1.0.0-beta.11] - 2026-10-08

### Fixes

- **desktop:** let users recover desktop tools after an unclean quit ([#289](https://github.com/OpenWaggle/OpenWaggle/pull/289))

## [1.0.0-beta.10] - 2026-10-07

### Fixes

- **updater:** install updates on the first restart and fit the macOS icon grid ([#286](https://github.com/OpenWaggle/OpenWaggle/pull/286))

## [1.0.0-beta.9] - 2026-10-05

### Features

- **stats:** add anonymous usage statistics and error reports ([#280](https://github.com/OpenWaggle/OpenWaggle/pull/280))

### Fixes

- **release:** retry transient hdiutil failures when building macOS DMGs ([#284](https://github.com/OpenWaggle/OpenWaggle/pull/284))

## [1.0.0-beta.7] - 2026-10-03

### Breaking changes

- **sessions:** show queued messages live, edit and reorder the queue, and make thinking level a Session setting ([#275](https://github.com/OpenWaggle/OpenWaggle/pull/275))

## [1.0.0-beta.6] - 2026-10-03

### Features

- **shell:** unified right panel with a panel rail ([#278](https://github.com/OpenWaggle/OpenWaggle/pull/278))
- **sessions:** generate short Session titles with a Title model ([#276](https://github.com/OpenWaggle/OpenWaggle/pull/276))

## [1.0.0-beta.4] - 2026-10-01

### Fixes

- **install:** match the installer's exact name in release checksums ([#272](https://github.com/OpenWaggle/OpenWaggle/pull/272))

## [1.0.0-beta.3] - 2026-10-01

### Fixes

- **sessions:** reach other projects and isolate Session scratch files ([#262](https://github.com/OpenWaggle/OpenWaggle/pull/262))

## [1.0.0-beta.2] - 2026-09-30

### Fixes

- **session-host:** stop Run replacement deadlocking on its own teardown ([#265](https://github.com/OpenWaggle/OpenWaggle/pull/265))
- **release:** rebuild macOS once when notarization loses Apple ([#269](https://github.com/OpenWaggle/OpenWaggle/pull/269))
- **release:** end quietly when the release PR is closed during validation ([#268](https://github.com/OpenWaggle/OpenWaggle/pull/268))
- **sessions:** save forks and keep branches on the conversation shown ([#267](https://github.com/OpenWaggle/OpenWaggle/pull/267))

## [1.0.0-beta.1] - 2026-09-30

### Features

- **release:** adopt the v1 release policy and update flow ([#264](https://github.com/OpenWaggle/OpenWaggle/pull/264))
- **cli:** add top-level help, run, status, and host commands ([#252](https://github.com/OpenWaggle/OpenWaggle/pull/252))

### Fixes

- **chat:** hold a sent message at the top until the reader scrolls ([#251](https://github.com/OpenWaggle/OpenWaggle/pull/251))
