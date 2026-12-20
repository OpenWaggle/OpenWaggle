---
title: "Settings reference"
description: "Every setting in the Settings window, with its values and default."
section: "Reference"
kind: "reference"
---

This page lists every setting in the Settings window, section by section, in the order the sidebar lists them. To open Settings, click the gear icon in the sidebar. For what each section is for and the changes people make most, see [Settings](/docs/configuration/app-settings).

Settings apply to the whole app unless the table says otherwise. A section with a project picker shows one project at a time. Picking a project there does not switch your conversation to it.

## General

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Chat instructions** | Any text | Empty | What the agent of every chat reads after OpenWaggle's own instructions. Sessions in a project don't get it. Under **Chats**. |
| **Open web links in** | **System browser**, **OpenWaggle** | **System browser** | Where web links open. Terminal links and detected local ports use it too. |
| **Voice language** | One of the 99 languages Whisper supports | Your system's language, or English when voice input does not support it | The language voice input writes your speech out in. Under **Voice input**. See [Voice input](/docs/using-openwaggle/attachments-voice#choose-the-language-you-dictate-in). |
| **Automatic compaction threshold** | 1 to 100 % | 80 % | Compacts before the next model request once context reaches this share of the model's window. |
| **Pi sessions** | **Ask**, **OpenWaggle**, **pi** (per project) | **Ask** | What happens when you send in a session the `pi` CLI used last. Kept in your app settings, not in the project. |
| **Codemode** | On, off | On, or your Pi `defaultTools` | Lets the agent write a short script that calls several tools in one step. |
| **Keep prompt caches warm** | **Off**, **While working**, **Between runs** | **While working**, or your Pi `cacheWarming` | When Pi resends the conversation so the provider keeps it cached. |
| **Update channel** | **Stable**, **Beta**, **Alpha** | The build's own channel | Which releases the app and `openwaggle update` install. Choosing **Alpha** asks you to confirm. |
| **Share anonymous usage statistics and error reports** | On, off | On in released builds | Sends anonymous usage statistics and error reports. Off deletes statistics not yet sent. |

Automatic compaction also runs by 400,000 tokens at the latest, whatever the percentage.

**Version** shows the installed version. **Latest version** shows the update status, with **Check now** and, once an update has downloaded, **Restart to update**.

Until you choose a channel, a Stable build follows Stable, an Alpha or Beta build follows its own channel, and a release candidate follows Beta.

Until you change **Codemode** or **Keep prompt caches warm** here, each follows your own Pi setting in `~/.pi/agent/settings.json` when you have set it, and the default above otherwise. Once you choose here, your OpenWaggle choice wins. OpenWaggle never writes either value to Pi's files.

| Pi value | Label |
| --- | --- |
| `off` | **Off** |
| `streaming` | **While working** |
| `idle` | **Between runs** |

The usage statistics switch is off and locked in a Dev build, during an automated test launch, and when `DO_NOT_TRACK`, `PI_TELEMETRY` or `CI` turns statistics off. See [Usage statistics and error reports](/docs/configuration/usage-statistics).

## Browser

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Let agents open and drive the preview browser** | On, off | On | Off withholds the browser tools and their instructions from agents. Your own browser panel still works. |
| **New preview tabs use** | Any browser profile | **Default** | The profile a new preview tab opens with. You can change it per tab. |
| **Viewport** | **Fill available space**, or a device size | **Fill available space** | The device size of a new tab. |
| **Zoom** | 25 % to 500 % | 100 % | The page zoom of a new tab. |
| **Appearance** | **System**, **Light**, **Dark** | **System** | The color scheme pages see in their media queries. |
| **Recording** | 30 FPS, 60 FPS | 30 FPS | Frames per second for preview recordings. |
| **Show agent-opened previews** | On, off | On | Shows a floating preview when an agent opens one without saying where. |

The zoom steps are 25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400 and 500 %.

**Profiles** lists the built-in **Default** and **Incognito** profiles and the ones you add. Default and your own profiles keep logins and site data. OpenWaggle clears Incognito when it quits. You can add up to 24 profiles, each with a name of up to 48 characters. **Import from** copies cookies from a browser installed on your computer into a profile. See [Browser preview](/docs/developer-workflow/browser-preview).

## Web search

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Web search** | On, off | On | Gives every chat and session the web search tools, from the next message. |
| **Search with** | **Automatic**, or one service | **Automatic** | Where every search goes. A service that needs a key can be picked once its key is saved. |
| **Order for Automatic** | The usable services, each checked or not, in order | Exa, then DuckDuckGo, both checked | The services **Automatic** tries, in order, when one reaches its limit or is down. |
| **Your own search service** | A name and an `https://` address | None | Adds a search service of your own. |
| **PDFs** | **Read on this computer**, **Datalab (needs a key)**, **Gemini (needs a key)** | **Read on this computer** | Where a PDF is turned into text. |
| **Pages that refuse a visit** | On, off | Off | Lets a hosted reader fetch a page that blocks a direct visit. |
| **GitHub links** | On, off | On | Clones the repository to read its files. |
| **YouTube and video** | On, off | On | Has Gemini answer questions about a video, when Gemini has a key or a browser sign-in. |
| **Browser sign-in for Gemini** | On, off | Off | Uses the Google sign-in in your browser. Reads that browser's cookies. |
| **Summaries** | On, off | Off | Has a small model summarize results first, on your model's credits. |

With **Automatic**, OpenAI's own search comes first when the session's model runs on a ChatGPT sign-in. Any other model, including one on an OpenAI API key or on Azure, starts with the first checked service in **Order for Automatic**. Once **OpenAI** is checked there, **Automatic** tries it only at its place, for every model, with any OpenAI sign-in or key. **Add key** beside a service saves its key, encrypted, in `web-search-keys.host.json` in the app data folder. **Order for Automatic** and the settings below it are under **Advanced**. See [Web search](/docs/using-openwaggle/web-search).

## Project actions

This section has a project picker. It lists the project's saved actions and the **Workspace preparation** setup and cleanup for worktrees OpenWaggle creates. OpenWaggle saves a new action for **Just me** unless you choose **Everyone working on this project**, which saves it in `.openwaggle/actions.json`. See [Project actions](/docs/configuration/project-actions).

## Shortcuts

Lists every keyboard command and project action shortcut, with search, **Add binding** and **Reset defaults**. The **Panels** group holds a shortcut for each right panel view. For the default keys and how bindings combine, see [Keyboard shortcuts](/docs/getting-started/keyboard-shortcuts).

## Appearance

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Color and syntax** | A theme for each of **Light**, **Dark**, **High Contrast Light** and **High Contrast Dark** | Light+, Dark+, GitHub Light High Contrast, GitHub Dark High Contrast | Code colors in the editor, Markdown, diffs, search and data views. |
| **Terminal colors** | A color for **Background**, **Foreground**, **Cursor**, **Selection** and **Scrollbar** | The active syntax theme's colors | Terminal-only colors. **Reset to theme** removes your changes. |
| **Interface** font | A font from the list, or a CSS font stack | System UI | Navigation and controls. |
| **Documents** font | A font from the list, or a CSS font stack | System UI | Chat and Markdown. |
| **Code** font | A font from the list, or a CSS font stack | System monospace | Code. |
| **Terminal** font | A font from the list, or a CSS font stack | Follows the Code font | The built-in terminal. |
| **Interface scale** | 85 to 125 %, in steps of 5 | 100 % | The size of the whole interface. |
| **Document text** | 12 to 22 px | 14 px | Chat and Markdown text size. |
| **Code text** | 10 to 24 px | 12 px | Code text size. |
| **Document spacing** | 120 to 200 %, in steps of 5 | 150 % | Line height of chat and Markdown text. |
| **Code line height** | 14 to 36 px, and at least 2 px more than the code text | 20 px | Line height of code. |
| **Terminal text** | 10 to 24 px | 14 px | Terminal text size. |
| **Code ligatures** | On, off | Off | Uses programming ligatures when the font has them. |
| **Terminal follows Code font** | On, off | On | Keeps the terminal font the same as the Code font. |
| **When the panel is closed** | **Keep rail visible**, **Hide rail** | **Keep rail visible** | Whether the panel rail stays on the right edge while the right panel is closed. |
| **Diff layout** | **Unified**, **Side by side** | **Unified** | One column, or old and new side by side. |
| **Wrap long lines** | On, off | Off | Wraps long diff lines instead of scrolling sideways. |
| **Reduce motion** | On, off | Off, following the operating system | On always keeps animation to a minimum. |

**Import** in **Color and syntax** adds VS Code JSON or JSONC themes, TextMate themes and grammars, VS Code extensions, and OpenWaggle theme packages. **Reset** in **Typography** puts every font and size back to its default. A custom font stack can be up to 240 characters. **Diff layout** and **Wrap long lines** also change from the diff panel's own controls. Appearance choices apply in every project. OpenWaggle does not read them from project files.

## Waggle Mode

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| Preset | A built-in or saved preset | None loaded | Loads two agents and their settings. **Save Changes** and **New Custom Preset** save to a presets file. |
| Agent A, Agent B | A name, a model and a role description each | Named Agent A and Agent B, using the session's model | The two agents that take turns. |
| **Stop when** | **Consensus**, **Manual** | **Consensus** | Whether the agents stop once they agree, or only when you stop them. |
| **Max turns** | 4 to 20 | 8 | The most turns before Waggle stops. |

See [Waggle](/docs/using-openwaggle/waggle-mode).

## Extensions

Lists your OpenWaggle and Pi extension packages, with controls to review, enable, update, disable and remove them. See [Extensions](/docs/extending/plugins).

## Skills

Has a project picker. Lists the skills found in the project's `.openwaggle/skills` and `.agents/skills` folders, with a switch to turn each one off for that project. See [Skills](/docs/extending/skills-system).

## Agents

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Agent-created Workers** | On, off | On | Lets agents start worker sessions to share a task. |
| **Workers per parent** | 1 or more | 4 | The most runs active at once by one parent session's direct workers. |
| **Active Workers** | 1 or more | 16 | The most worker runs active at once across the app, in every Hive, counting sessions agents launch, create or fork and runs agents start in your sessions. |

Both limits apply to agents' work only. Your runs in sessions you made never count toward them, and a message you send, a new session and a reply to a Queen are never refused because of them. OpenWaggle refuses a new worker run that would pass either limit, with an error the agent can retry. It does not queue the run. A run OpenWaggle starts for a parent whose workers reported is the exception and is retried when another run ends, as the [Hive reference](/docs/reference/hive#run-limits) describes. Saved sessions, queued follow-ups, searches, waits and exports do not count toward the limits. A project's `.openwaggle/settings.json` can set its own **Agent-created Workers** and **Workers per parent**, and the file wins.

**Saved project overrides** appears only when an older version saved per-project values. **Clear saved value** removes one. It does not change a project file.

Below the limits, pick a project to read its agent definitions and turn each one on or off for new sessions. See [Agent definitions](/docs/extending/agent-definitions).

## Memory

A picker at the top chooses **Personal notes** or a project, such as **Project · jotter**. **Personal notes** shows these settings, **Where notes are kept**, the notes folder card and the notes list:

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Notes in Chats** | On, off | On on a new install. Off if you had sessions before Memory, until you turn it on | Chats read your Personal notes and save new ones. |
| **Use my Personal notes in projects** | On, off | Same as **Notes in Chats** | Sessions in projects read your Personal notes. They never save to them. |
| **Ask me before saving** | On, off | Off | Every save, correction and removal waits for your approval. One after outside content always does. |
| **Always-loaded limit** | 400, 800, 1,600 or 3,000 tokens | 800 tokens | How much pinned notes may take at the start of a session. |

A project in the picker shows one switch for that project instead:

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Use my Personal notes here** | On, off | On | Sessions in this project read your Personal notes. Dimmed and off while **Use my Personal notes in projects** is off. |

Tokens are OpenWaggle's own estimate, 3 characters per token, the same for every model. Each pinned note counts as its line at the start of a session, with its ID and a line break: `- [ID] text`. Details do not count. A pinned page you wrote in your Obsidian vault loads whole, so its whole text counts. Lowering the limit deletes nothing. Sessions load pinned notes oldest first, as many as fit, and the page marks the rest **Not loaded: over the limit**. A save, a pin or an edit that would pass the limit is refused.

**Where notes are kept** chooses one place, marked **In use**:

| Option | Default | What it does |
| --- | --- | --- |
| **OpenWaggle (built-in)** | Yes | Keeps notes in a folder of Markdown files, shown on the notes folder card below. |
| **Obsidian vault** | No | Keeps notes in your Obsidian vault. Choosing it shows its setup first. |

Switching to another place when you have notes asks **Copy your N notes into** the new place, with **Copy**, **Start empty** and **Cancel**. **Copy** keeps each note's fields and pin, skips notes the new place already holds, copies only the agent's pages from a vault, and copies a pinned note that would pass the limit as on demand. Your notes stay in the old place either way. See [Switch where notes are kept](/docs/using-openwaggle/memory#switch-where-notes-are-kept).

The Obsidian vault setup:

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Vault** | A folder | None | Your vault's folder, picked with **Choose vault…**. Never created. **Open folder** shows it. |
| **The agent's folder** | A folder inside the vault, not a hidden one such as `.obsidian` | `OpenWaggle` | Where the agent writes its own pages. Changing it moves no page. |
| **Left out** | Folders inside the vault | None | Folders the agent never reads. `.obsidian/` and `.trash/` are always left out. |
| **Keep notes in this vault** | Button | | Switches to the vault. Shown until the vault is in use, and needs a vault. |

See [Keep notes in your Obsidian vault](/docs/using-openwaggle/memory#keep-notes-in-your-obsidian-vault).

**Import from other tools…** imports another tool's memory into your Personal notes, in the place in use:

| Control | What it does |
| --- | --- |
| A found file | Hermes Agent's `MEMORY.md` and `USER.md` (its home and each profile) or OpenClaw's (`~/.openclaw/workspace`), with its entry count. Opens the review. |
| **Choose a file…** | Picks any Markdown file and opens the review. |
| A note's box | Ticked to import. Starts unticked for a note marked **Already in your notes**. |
| **Edit** | Changes the note's text, up to 300 characters, and its details, up to 4,000. |
| **Back** | Returns to the list of files. |
| **Import** | Imports the ticked notes, on demand, then shows how many it imported, skipped and could not import. |

A Hermes file splits at each `§` line. Any other file splits into its top-level bullets and paragraphs. Secrets are removed before a note shows. The other tool's files are never changed. See [Import from other tools](/docs/using-openwaggle/memory#import-from-other-tools).

With **OpenWaggle (built-in)** in use, the notes folder card reads **Kept by Comb, the built-in notes store**, with the folder's path, your home folder shortened to `~`:

| Control | What it does |
| --- | --- |
| **Open folder** | Shows the folder in your file manager. |
| **Change folder…** | Picks another folder for your Personal notes. |
| **Use the default folder** | Goes back to the default folder. Shown only after you chose one. |

The default folder is `memory/personal/` in the app data folder. See [Data and file locations](/docs/reference/data-locations#memory-notes). Changing the folder does not move your notes. The notes already saved stay in the old folder, and the agent reads the notes the new one holds. OpenWaggle never creates a folder you chose. If it is missing, such as on a drive that is not connected, the notes cannot be read, and runs continue without them and say so.

The notes list has three groups:

| Group | Notes in it |
| --- | --- |
| **Always loaded** | Pinned notes, with a meter of the tokens they take against the limit. |
| **On demand** | Notes the agent finds by searching. |
| **Expired** | Notes past their **Until** date, with **Delete expired**. Shown only when there are some. |

Each group shows its first 200 notes. **Show N more** below them shows up to 200 more. A page you wrote in your vault shows the start of its text, about 300 characters.

| Note action | What it does |
| --- | --- |
| **Pin: always load** | Moves the note to **Always loaded**. Refused when it would pass the limit. |
| **Unpin: load on demand** | Moves the note to **On demand**. |
| **Edit** | Changes **Note**, up to 300 characters, **Details**, up to 4,000, and **Until**. **No end date** clears the date. |
| **Delete** | Deletes the note, with **Undo** on the line that follows. |

A note shows its source, **From** and the chat or session that saved it, **From a deleted Chat**, or **Written by you**. A page you wrote in your vault shows **Your page in the vault**, with its folder when it is not at the top, and **Read-only**, and has only **Pin: always load** or **Unpin: load on demand**. Its tags are **Confirmed by you** for a save you approved, **Until** and its last day, and **Not loaded: over the limit**. An **Until** date lasts through the end of that day in your computer's time zone.

The last line counts what happened on this computer in the last 30 days: notes saved, undone in the chat, deleted and edited. The counts never leave your computer unless usage statistics are on, which send two of them as ranges. See [Usage statistics fields](/docs/reference/usage-statistics-fields#memory-fields).

See [Memory](/docs/using-openwaggle/memory).

## Scheduled tasks

Lists scheduled tasks for **All projects**, one project, or **Chats**, the tasks that belong to no project. See [Scheduled tasks](/docs/using-openwaggle/scheduled-tasks).

## Permissions

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Default access mode** | **YOLO (Full Access)**, **Ask for Approval** | **Ask for Approval** (**YOLO (Full Access)** if you used OpenWaggle before Ask for Approval became the default and never chose one) | The access mode of every project and session that has not chosen its own. |
| **Selected project** | **Use default**, **YOLO (Full Access)**, **Ask for Approval** | **Use default** | The access mode of the project chosen in the picker. Saved in the project's `.openwaggle/settings.json`. |
| **Saved approvals** | A list, with **Revoke** on each | Empty | The approvals you kept with **Always allow** for the selected project. |

In `.openwaggle/settings.json`, the modes are `yolo` and `ask-for-approval`. See [Approvals and permissions](/docs/configuration/approvals-permissions).

## MCP

Lists your MCP servers with controls to add, turn off, sign in to and inspect them, and to choose how the agent reaches their tools. See [MCP connections](/docs/configuration/mcp).

## Worktrees

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **New Sessions run in** | **Current checkout**, **A new worktree** | **Current checkout** | Where a new session works. You can change it before the session's first message. |
| **Remove worktrees of archived Sessions automatically** | On, off | Off | Removes a worktree once every session in it has been archived long enough. |
| **After archiving for** | 7, 14, 30, 60 or 90 days | 30 days | How long every session in a worktree must stay archived before OpenWaggle removes it. |

The rest of the section lists the worktrees of every project in three groups, **Safe to remove**, **Needs a decision** and **In use**, with the space each would free. See [App settings](/docs/configuration/app-settings#clean-up-worktrees).

## Archived items

Lists archived sessions and branches, with **Search**, filters for **Project**, **Archived date** and **Type**, and **Sort**. You can restore or open each item, and delete archived sessions for good. You can select up to 1,000 matches at once. See [App settings](/docs/configuration/app-settings#find-and-restore-archived-sessions).

## Connections

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **API Key Providers** | A key per provider, with **Test**, **Save** and **Clear** | None | Saves a provider's API key through Pi. |
| **OAuth Providers** | A switch per provider | Off | Signs in to a provider in your browser. |
| **Source control** | Hosts, each with a provider and accounts | None | Which hosts use GitHub or GitLab, through the `gh` and `glab` CLIs. **Add host…** adds one. |
| **Open pull and merge requests in** | **OpenWaggle**, **Provider website** | **OpenWaggle** | Where a click on a pull or merge request opens. Cmd or Ctrl-click opens the other one. |
| **Available Models** | A checkbox per model | None | Which models appear in the model selector. |
| **Default model** > **All projects** | Any enabled model | The model you picked before this setting existed, or **No default set** | The model a new session starts on when nothing else names one. |
| **Default model** > **Only me** | Any enabled model, or **None** | **None** | A project's default for you only. Outranks **Shared**. |
| **Default model** > **Shared** | Any enabled model, or **None** | **None** | A project's default for everyone, saved as `defaultModel` in its `.openwaggle/settings.json`. Outranks **All projects**. |
| **Provider Restrictions** | Per provider: **Inherited**, **Allowed**, **Blocked**; an **Only allowed providers** switch per scope | All providers allowed | Which providers each project's sessions may use. The app-wide scope covers every project; a folder scope covers every project inside it. Turning the switch on keeps every provider the scope allows at that moment, and you block the rest one by one. Each scope collapses to a one-line summary. See [Per-project configuration](/docs/configuration/per-project-config#providers). |
| **Title model** | **Automatic**, **Off**, or any enabled model | **Automatic** | Which model writes session titles. |

**In use** shows the model a new session in that project starts on and which default chose it. A default is skipped with the reason **not available to you** when Pi does not list it for you in that project, or **refused by this project's providers** when the project's provider restrictions block it. When no default can run, the first enabled model of an allowed provider is used. When no enabled model belongs to an allowed provider, a new session keeps the **All projects** model. When that model is missing too, or the project's provider restrictions block it, **In use** reads **No model available · No enabled model from an allowed provider**, and a new session there cannot start until you enable a model from an allowed provider. **Remove** clears a project's **Only me** and **Shared** defaults, and asks first when it would clear a **Shared** one.

A key test sends one short prompt and gives up after 15 seconds. See [API keys](/docs/providers/api-key-auth) and [Browser sign-in](/docs/providers/oauth-auth). For source control hosts and accounts, see [Pull and merge requests](/docs/developer-workflow/pull-requests#how-openwaggle-recognizes-a-host).

| **Title model** choice | What happens |
| --- | --- |
| **Automatic** | The cheapest available model from each session's own provider and model family writes its title, with the same sign-in and region. When you signed in to that provider with a subscription (browser sign-in), the session's own model writes it. |
| A model | That model writes every title. |
| **Off** | OpenWaggle generates no titles. Sessions keep their opening message as the title, and **Regenerate title** is hidden. |

When you pick a model, each session's opening message and each worker's task go to that model's provider, and so does up to about 8,000 characters of the conversation when a title is refined or regenerated. If the model fails, OpenWaggle tries the session's own model.

Titles use the models of each session's project, so a provider or virtual model that a project's Pi extension adds can write titles for that project's sessions.
