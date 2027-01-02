---
title: "Settings reference"
description: "Every setting in Settings and on the sidebar pages, with its values and default."
section: "Reference"
kind: "reference"
---

This page lists every setting in Settings, section by section, in the order Settings lists them, then the settings on the [sidebar pages](#sidebar-pages). To open Settings, click **Settings** at the bottom of the sidebar. For what each section is for and the changes people make most, see [Settings](/docs/configuration/app-settings).

Settings apply to the whole app unless the table says otherwise. A section or page with a project picker shows one project at a time. Picking a project there does not switch your conversation to it.

## General

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Chat instructions** | Any text | Empty | What the agent of every chat reads after OpenWaggle's own instructions. Sessions in a project don't get it. Under **Chats**. |
| **Open web links in** | **System browser**, **OpenWaggle** | **System browser** | Where web links open. Terminal links and detected local ports use it too. |
| **Voice language** | One of the 99 languages Whisper supports | Your system's language, or English when voice input does not support it | The language voice input writes your speech out in. Under **Voice input**. See [Voice input](/docs/using-openwaggle/attachments-voice#choose-the-language-you-dictate-in). |
| **Automatic compaction threshold** | 1 to 100 % | 80 % | Compacts before the next model request once context reaches this share of the model's window. |
| **Resume runs when a usage limit resets** | On, off | Off | At a provider usage limit's reset, a paused run tries again on the same model. Never for credits. Under **Usage limits**. |
| **Pi sessions** | **Ask**, **OpenWaggle**, **pi** (per project) | **Ask** | What happens when you send in a session the `pi` CLI used last. Kept in your app settings, not in the project. |
| **Codemode** | On, off | On, or your Pi `defaultTools` | Lets the agent write a short script that calls several tools in one step. |
| **Keep prompt caches warm** | **Off**, **While working**, **Between runs** | **While working**, or your Pi `cacheWarming` | When Pi resends the conversation so the provider keeps it cached. |
| **Update channel** | **Stable**, **Beta**, **Alpha** | The build's own channel | Which releases the app and `openwaggle update` install. Choosing **Alpha** asks you to confirm. |
| **Share anonymous usage statistics and error reports** | On, off | On in released builds | Sends anonymous usage statistics and error reports. Off deletes statistics not yet sent. |

Automatic compaction also runs by 400,000 tokens at the latest, whatever the percentage.

**Version** shows the installed version. **Latest version** shows the update status, with **Check now** and, once an update has downloaded, **Restart to update**.

Until you choose a channel, a Stable build follows Stable, an Alpha or Beta build follows its own channel, and a release candidate follows Beta.

**Session Host**, the last group, has **Restart Session Host** with **Restart**, an action rather than a setting. It ends this computer's Session Host and starts a new one, and asks first when agent runs are active. See [Restart the Session Host](/docs/configuration/session-recovery#restart-the-session-host).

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
| **Appearance** | **System**, **Light**, **Dark** | **System** | The color scheme pages see in their media queries, where **System** passes on OpenWaggle's own Appearance in the app's preview ([not in the headless browser](/docs/developer-workflow/browser-preview#when-the-desktop-app-is-not-open)). |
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
| **Appearance** (under **Light and dark**) | **System**, **Light**, **Dark** | **System** for a new install, **Dark** for an install that already existed | The Appearance of every window, pop-outs included, which under **System** follows the operating system as it changes. |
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
| **Use git host avatars as project icons** | On, off | On | Lets a project with no icon of its own show its GitHub owner's avatar, downloaded from github.com and kept for 7 days. Off, nothing is requested, and icons found in the project folder still show. |
| **Reduce motion** | On, off | Off, following the operating system | On always keeps animation to a minimum. |

**Import** in **Color and syntax** adds VS Code JSON or JSONC themes, TextMate themes and grammars, VS Code extensions, and OpenWaggle theme packages. **Reset** in **Typography** puts every font and size back to its default. A custom font stack can be up to 240 characters. **Diff layout** and **Wrap long lines** also change from the diff panel's own controls. Appearance choices apply in every project. OpenWaggle does not read them from project files.

## Permissions

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Default access mode** | **YOLO (Full Access)**, **Ask for Approval** | **Ask for Approval** (**YOLO (Full Access)** if you used OpenWaggle before Ask for Approval became the default and never chose one) | The access mode of every project and session that has not chosen its own. |
| **Selected project** | **Use default**, **YOLO (Full Access)**, **Ask for Approval** | **Use default** | The access mode of the project chosen in the picker. Saved in the project's `.openwaggle/settings.json`. |
| **Saved approvals** | A list, with **Revoke** on each | Empty | The approvals you kept with **Always allow** for the selected project, then the ones kept on this computer, marked **This machine**. |

In `.openwaggle/settings.json`, the modes are `yolo` and `ask-for-approval`. See [Approvals and permissions](/docs/configuration/approvals-permissions).

## Worktrees

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **New Sessions run in** | **Current checkout**, **A new worktree** | **Current checkout** | Where a new session works. You can change it before the session's first message. |
| **Start new worktrees from remote by default** | On, off | On | Fetches the base branch's tracked remote tip before creating a new worktree. Falls back to the local branch when offline or when no remote branch exists. |
| **Fast worktree checkout** | On, off | On | Clones clean tracked files with copy-on-write on macOS APFS and pre-warms a clean worktree in the background. Falls back to standard Git checkout when unavailable. |
| **Branch naming** | **Prefix + prompt**, **Custom instructions**, **Off (session ID)** | **Prefix + prompt** | How OpenWaggle names new session worktree branches from your opening message. |
| **Branch prefix** | Up to 40 characters | `ow` | Prefix added before generated slugs in **Prefix + prompt** mode. |
| **Custom naming instructions** | Up to 500 characters | Empty | Prompt instructions used in **Custom instructions** mode to shape generated branch names. |
| **Worktrees folder** | Any local folder path, or empty for default | `~/.openwaggle/worktrees` | Root folder where OpenWaggle creates new managed worktrees. Existing worktrees stay where they were created. |
| **Remove worktrees of archived Sessions automatically** | On, off | Off | Removes a worktree once every session in it has been archived long enough. |
| **After archiving for** | 7, 14, 30, 60 or 90 days | 30 days | How long every session in a worktree must stay archived before OpenWaggle removes it. |

The rest of the section lists the worktrees of every project in three groups, **Safe to remove**, **Needs a decision** and **In use**, with the space each would free. See [App settings](/docs/configuration/app-settings#clean-up-worktrees).

## Connections

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **API Key Providers** | A key per provider, with **Test**, **Save** and **Clear** | None | Saves a provider's API key through Pi. |
| **OAuth Providers** | A switch per provider | Off | Signs in to a provider in your browser. |
| **Source control** | Hosts, each with a provider, accounts and, for GitHub and TanStack Source, the credential in use | None | Which hosts use GitHub, GitLab or TanStack Source. GitHub uses a saved token, a token variable or the `gh` sign-in. TanStack Source uses a saved token, `SRC_TOKEN` or the `src` sign-in. GitLab uses `glab`. **Add host…** adds one. **Add token**, **Replace token** and **Remove token** manage a GitHub or TanStack Source host's saved token. See [Choose the GitHub credential](/docs/developer-workflow/pull-requests#choose-the-github-credential) and [Choose the TanStack Source credential](/docs/developer-workflow/pull-requests#choose-the-tanstack-source-credential). |
| **Network proxy** > **Proxy address** | An `http` or `https` proxy address, or empty | Empty, so the `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` of your login shell apply | The proxy every request and command of OpenWaggle goes through. Saved as `httpProxy` in Pi's `~/.pi/agent/settings.json`. Applies without a restart. See [Use a proxy](/docs/configuration/app-settings#use-a-proxy). |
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

## Sidebar pages

These pages have rows in the sidebar's **Pages** section and open beside it. See [Open a page](/docs/using-openwaggle/sidebar#open-a-page). They are listed in their default order. **Pull requests & Issues** and **Usage & Cost** have no settings, so they are not listed here.

### Scheduled tasks

Lists scheduled tasks for **All projects**, one project, or **Chats**, the tasks that belong to no project. See [Scheduled tasks](/docs/using-openwaggle/scheduled-tasks).

### Memory

A picker at the top chooses **Personal notes** or a project, such as **Project · jotter**. **Personal notes** shows these settings, the **Memory providers** card, **Import from other tools…** and the notes list:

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

Tokens are OpenWaggle's own estimate, 3 characters per token, the same for every model. Each pinned note counts as its line at the start of a session, with its ID and a line break: `- [ID] text`. A page you wrote yourself, such as one in your Obsidian vault, counts its text too, up to 4,000 characters. The details of any other note do not count. Lowering the limit deletes nothing. Sessions go through the pinned notes in the order the page lists them and load each one that still fits. The page marks the rest **Not loaded: over the limit**. A save, a pin or an edit that would pass the limit is refused.

The **Memory providers** card lists Comb and every Memory provider an extension adds, each with a switch. See [Memory providers](/docs/using-openwaggle/memory#memory-providers).

| Control | What it does |
| --- | --- |
| **Save new notes to** | Where new notes go: a provider that is on and not read-only. Shown when there is more than one provider. Comb by default. |
| A provider's switch | Turns the provider on or off. Comb starts on and extension providers off. Locked on the provider new notes go to. |
| **Manage in Extensions** | Opens the extension's details on the **Extensions** page. |
| **Find memory extensions** | Opens **Browse** on the **Extensions** page with **Memory** chosen. |
| **Copy notes…** | Copies Personal notes from one provider into another. Shown when two providers that take new notes are on and running. |

While Comb is on, its row shows **Folder** with the folder's path, your home folder shortened to `~`:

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

| Note action | What it does |
| --- | --- |
| **Pin: always load** | Moves the note to **Always loaded**. Refused when it would pass the limit. |
| **Unpin: load on demand** | Moves the note to **On demand**. |
| **Edit** | Changes **Note**, up to 300 characters, **Details**, up to 4,000, and **Until**. **No end date** clears the date. Not on a read-only note. |
| **Delete** | Deletes the note, with **Undo** on the line that follows. Not on a read-only note. |
| **Open where it is kept** | Opens the provider's link to the note: an `https:` link in your browser, or a link its extension declares, such as `obsidian:`, in that app once you allow it. Only the note apps in the [manifest reference](/docs/extending/extension-manifest#note-links) open. Shown when the provider gives one. |

A group shows 200 notes at first. **Show 200 more** adds the next ones.

A note shows its source, **From** and the chat or session that saved it, **From a deleted Chat**, **Written by you**, or **Imported from** and a file. While more than one provider is on, it names the provider that has it. Its tags are **Read-only**, **Confirmed by you** for a save you approved, **Until** and its last day, and **Not loaded: over the limit**. An **Until** date lasts through the end of that day in your computer's time zone.

The last line counts what happened on this computer in the last 30 days: notes saved, undone in the chat, deleted and edited. The counts never leave your computer unless usage statistics are on, which send two of them as ranges. See [Usage statistics fields](/docs/reference/usage-statistics-fields#memory-fields).

See [Memory](/docs/using-openwaggle/memory).

### Archived items

Lists archived sessions and branches, with **Search**, filters for **Project**, **Archived date** and **Type**, and **Sort**. You can restore or open each item, and delete archived sessions for good. You can select up to 1,000 matches at once. See [Find and restore archived sessions](/docs/using-openwaggle/sidebar#find-and-restore-archived-sessions).

### Skills

Has a project picker. Lists the skills found in the project's `.openwaggle/skills` and `.agents/skills` folders, with a switch to turn each one off for that project. See [Skills](/docs/extending/skills-system).

### Agents

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| **Agent-created Workers** | On, off | On | Lets agents start worker sessions to share a task. |
| **Workers per parent** | 1 or more | 4 | The most runs active at once by one parent session's direct workers. |
| **Active Workers** | 1 or more | 16 | The most worker runs active at once across the app, in every Hive, counting sessions agents launch, create or fork and runs agents start in your sessions. |

Both limits apply to agents' work only. Your runs in sessions you made never count toward them, and a message you send, a new session and a reply to a Queen are never refused because of them. OpenWaggle refuses a new worker run that would pass either limit, with an error the agent can retry. It does not queue the run. A run OpenWaggle starts for a parent whose workers reported is the exception and is retried when another run ends, as the [Hive reference](/docs/reference/hive#run-limits) describes. Saved sessions, queued follow-ups, searches, waits and exports do not count toward the limits. A project's `.openwaggle/settings.json` can set its own **Agent-created Workers** and **Workers per parent**, and the file wins.

**Saved project overrides** appears only when an older version saved per-project values. **Clear saved value** removes one. It does not change a project file.

Below the limits, pick a project to read its agent definitions and turn each one on or off for new sessions. See [Agent definitions](/docs/extending/agent-definitions).

### Extensions

An install box at the top takes an npm package, a git address, an https, ssh or git URL, a **Zip…** or a **Folder…**, with the line "An extension runs code on your computer with your permissions. Install only what you trust." Below it are two tabs:

| Tab | What it shows |
| --- | --- |
| **Installed (N)** | One row per extension, grouped by all projects and each project, with its version, source, label, repository link, **Update**, **Remove**, an on/off switch and **Disable for project**. Click a row for its details and its own settings sections |
| **Browse** | The extensions listed on openwaggle.ai, by category, sorted by **Most popular**, **Most downloaded**, **Recently updated**, **Newest** or **A–Z**, in a list or a grid, each with **Install** |

See [Install extensions](/docs/extending/plugins).

### MCP

Lists your MCP servers with controls to add, turn off, sign in to and inspect them, and to choose how the agent reaches their tools. See [MCP connections](/docs/configuration/mcp).

### Waggle Mode

The page saves each change as you make it. It has a Sequential Waggle part for pairs and a Parallel Waggle part for lineups and defaults.

| Setting | Values | Default | What it does |
| --- | --- | --- | --- |
| Pair | A built-in or custom pair | The first pair | The saved setup the cards select to edit. Built-in pairs are read-only. **Duplicate to edit** copies one. |
| Agent A, Agent B | A name, a color, a model and instructions each | Per pair. The model is **Session model** | The two agents that take turns. |
| **Max turns** | 2 to 20 | 8 | The most turns before the Waggle stops. It always applies. |
| **Stop early on agreement** | On, off | On | Whether the Waggle stops before the turn limit once both agents call `waggle_agree`. |
| Lineup | A name and a list of models | None | A saved set of models for a Parallel Waggle. Each model has a thinking level and 1 to 4 attempts. |
| **Where attempts run** | **Separate worktrees**, **Shared folder** | **Separate worktrees** | Where each attempt of a Parallel Waggle works. |
| **Fuse automatically** | On, off | Off | Starts a fusion once every attempt has finished. |
| **Fusion model** | A model you turned on | None | The model of an automatic fusion. It shows when **Fuse automatically** is on. |

See [Waggle](/docs/using-openwaggle/waggle-mode).
