---
title: "App settings"
description: "Find settings for models, permissions, appearance, browser previews, and project tools."
order: 8
section: "Customize"
kind: "guide"
---

Settings is where you connect models, decide how much the agent may do on its own, and adjust how OpenWaggle looks and behaves. Click **Settings** at the bottom of the sidebar to open it. For a first setup you need two sections: **Connections** to connect a model, and **Permissions** to choose an access mode. Leave the rest alone until you need it. The [Settings reference](/docs/reference/settings) lists every setting, with its values and default.

Settings has ten sections: **General**, **Notifications**, **Browser**, **Web search**, **Project actions**, **Shortcuts**, **Appearance**, **Permissions**, **Worktrees** and **Connections**. The places you come back to are not in Settings. **Pull requests**, **Scheduled tasks**, **Memory**, **Usage & Cost**, **Archived items**, **Skills**, **Agents**, **Extensions**, **MCP** and **Waggle Mode** are pages, with their own rows in the sidebar, and they open beside it. See [Open a page](/docs/using-openwaggle/sidebar#open-a-page).

Most settings apply to the whole app. A few sections have a project picker so you can look at one project's settings. Picking a project there does not switch your conversation to it, so check which project is selected before you change something. A project can also keep its own values for some settings, such as its default model and its worker limits, in a file in its folder. See [Per-project configuration](/docs/configuration/per-project-config).

The [Settings reference](/docs/reference/settings) goes through every section in the order Settings lists them, with each setting's values and default. The sections below cover the changes people make most.

## Connect a model

In **Connections**, expand **API Key Providers** to save a key or **OAuth Providers** to sign in through your browser. Then turn on the models you want under **Available Models**. The model selector beside the message box shows the models that are turned on and available through a connected provider. See [Providers and models](/docs/providers/overview).

Turning a model on only adds it to the selector. A session that already uses another model, for example one you continue from the `pi` CLI, keeps that model as long as its provider is signed in, the same way `pi --resume` does. If the session's model is gone, such as a virtual model whose extension you removed, the session continues on the model that answered last and the run says so. If the provider is not signed in or the project does not have the model, sending a message tells you which model is missing and where to connect it. A model you turned on from one project's extensions stays on when you open another project, but it shows only where that project's model list has it.

**Default model** chooses the model new sessions start on, for all projects or for one project, and shows which one each project uses. See [Choose the model new sessions start on](/docs/providers/overview#choose-the-model-new-sessions-start-on).

**Title model** chooses which model writes [session titles](/docs/using-openwaggle/chat-and-tools#session-titles). **Automatic** uses the cheapest model from each session's own provider, or the session's own model when you signed in to that provider with a subscription. Choosing a specific model sends each session's opening message to that model's provider. The [Settings reference](/docs/reference/settings#connections) lists exactly what each choice sends.

## Use a proxy

If your network reaches the internet only through a proxy, open **Connections**, enter its address under **Network proxy** > **Proxy address**, and click **Save**. Model requests, pull requests, MCP servers, web search, update checks and extension installs then go through it. So do the commands OpenWaggle starts, such as `git`, `gh`, `glab` and the agent's shell commands, and the `openwaggle update`, `setup` and `providers` commands. **Remove** clears the address. Your shell's proxy then applies again, if it has one.

Write the address as `http://proxy.example.com:8080`. An address without a scheme, such as `proxy.example.com:8080`, means `http://`. If the proxy asks for a user name and password, put them in the address: `http://user:password@proxy.example.com:8080`. OpenWaggle shows the address with them hidden, as `http://***@proxy.example.com:8080`. The agent's shell commands can still use the password, but their output shows `[redacted]` in its place. A proxy that starts with `socks5://` is refused, because OpenWaggle supports only `http` and `https` proxies.

With no address saved, OpenWaggle uses `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` from your login shell. The line under the field says which proxy is in use and where it came from. Hosts listed in `NO_PROXY`, and this computer, are always reached directly.

A saved proxy applies to new requests right away, with no restart. A command that is already running keeps the proxy it started with. The address is saved as `httpProxy` in Pi's `~/.pi/agent/settings.json`. The `pi` CLI uses it too, but only when `HTTPS_PROXY` and `HTTP_PROXY` are not set in its terminal.

If `httpProxy` in that file is not a valid address, for example after an edit by hand, OpenWaggle uses no proxy at all, not even your shell's. **Network proxy** then shows **No proxy is in use** under the field, with a message that says what is wrong. Save a valid address, or click **Remove** to go back to your shell's proxy.

Behind a proxy, the proxy decides which MCP servers can be reached, as it does for a browser. OpenWaggle still refuses a server whose name it finds on a private network, as it does without a proxy. An MCP server reached over WebSocket (a `ws://` or `wss://` address) does not go through the proxy, so it cannot be reached on a network that reaches the internet only through one.

If the proxy cannot be reached, errors name it, for example **The proxy http://proxy.example.com:8080 failed: connect ECONNREFUSED**.

The proxy variables OpenWaggle reads are listed in [Environment variables](/docs/reference/environment-variables#network-proxy).

## Choose how much the agent can do alone

Open **Permissions** and set **Default access mode**. **Ask for Approval** makes the agent ask before protected actions. It is not a read-only mode. A new install starts on **Ask for Approval**. If you used OpenWaggle before that became the default and never chose a mode, you keep **YOLO (Full Access)**. A project can have its own mode under **Selected project**, and **Use default** removes it. See [Approvals and permissions](/docs/configuration/approvals-permissions).

## Give every chat the same instructions

**General > Chats > Chat instructions** is text that the agent of every [chat](/docs/using-openwaggle/chats) reads after OpenWaggle's own instructions, such as the language to answer in. Sessions in a project don't get it. OpenWaggle saves it when you click away from the box or leave Settings.

## Control compaction and the agent's tools

**General > Context compaction** sets when OpenWaggle shrinks the older part of a long conversation so it can continue. **Automatic compaction threshold** starts at 80% of the model's context window, and compaction runs by 400,000 tokens at the latest, whatever the percentage. The setting covers every model, project and session. The model decides whether compaction uses the provider's own method or a portable summary. There is no switch for that. See [Context and compaction](/docs/using-openwaggle/context-management).

**General > Usage limits** has **Resume runs when a usage limit resets**. It is off by default. When it is on, a run that a provider's usage limit paused tries again on the same model at the reset time the provider gave. Runs out of credits always wait for you, and OpenWaggle must be running at the reset. See [Resume runs when a usage limit resets](/docs/providers/overview#resume-runs-when-a-usage-limit-resets).

**General > Agent tools** has two settings that OpenWaggle passes to Pi:

- **Codemode** lets the agent write a short script that calls several tools in one step. It is on unless you turn it off. Each tool the script calls still asks for approval when it normally would. See [Codemode](/docs/using-openwaggle/codemode).
- **Keep prompt caches warm** decides whether Pi resends the conversation during long tool calls, so the provider keeps it cached and the next request does not pay to rebuild it. **While working**, the default, refreshes only when Pi expects the refresh to save more than it costs. **Off** never refreshes. **Between runs** also keeps refreshing for up to 30 minutes after the agent finishes, in case you reply. Pi expects a reply less often than a next tool call, so it refreshes less often then.

Cache refreshes stop when you start a new run, compact, branch, archive or delete the session, or quit OpenWaggle. They count toward the session's usage and show in the context meter's session cost the next time it updates.

Until you change these two here, they follow `defaultTools` and `cacheWarming` in your own `~/.pi/agent/settings.json` if you set them there. OpenWaggle reads your Pi settings again for each run, so a change there applies to the next run. Once you choose in OpenWaggle, your choice wins, and OpenWaggle never writes it to Pi's files. The Pi command line keeps its own choices.

## Continue sessions from the pi CLI

**General > Pi sessions** lists your projects. For each one, choose what happens when you send in a session that the `pi` CLI used last: **Ask** (the default), **OpenWaggle** to continue it here without asking, or **pi** to open the session's terminal with the `pi` command typed in. OpenWaggle stores the choice in your own settings, not in the project, so everyone on the project chooses for themselves.

## Update OpenWaggle

**General > About & Updates** shows your version and **Update channel**. Until you choose a channel, a Stable build follows Stable, an Alpha or Beta build follows its own channel, and a release candidate follows Beta. Beta also gets release candidates and Stable releases. Alpha gets Alpha, Beta, release candidate and Stable releases. Switching to Alpha asks you to confirm first.

Changing the channel saves it and checks for an update straight away. It never installs an older version. Until the first Stable release is out, Stable has nothing to install and says you are up to date. The app and `openwaggle update` share the channel setting.

Click **Check now** to check again. While an update downloads or waits to install, a button appears at the bottom of the sidebar, to the right of **Settings**. Its icon shows the state: a ring that fills as the update downloads, a highlighted button with an up arrow when it is ready, a clock with the number of runs it is waiting for, a warning when the install failed, and a spinner while it installs. Hover it to read the state, or click it for details and the button that installs the update. While the sidebar is hidden, a dot on the **Show sidebar** button at the top left says the sidebar has an update to show. The dot is red when an install failed.

A downloaded update installs only when you click **Restart to update**, in the sidebar or in Settings. Quitting the app the normal way does not install it. Before restarting, OpenWaggle checks again that the update fits your channel.

The [changelog](https://openwaggle.ai/changelog/) lists what changed in each release.

If agent runs are still working when you click **Restart to update**, OpenWaggle asks what to do. **Restart when idle** waits and installs as soon as no run is active, and the status line and the sidebar button say how many runs it is waiting for. **Restart now** stops the runs and installs. **Cancel** leaves the runs going and installs nothing.

While the update installs, OpenWaggle stops its background Session Host and quits. It reopens on its own once the update is in place, usually within a few seconds. If you open it yourself before then, the install fails. On macOS an update cannot install while another OpenWaggle process is running, such as `openwaggle mcp serve` used by another agent or `openwaggle hive wait` in a terminal. When an update did not install, the sidebar button shows a warning shortly after OpenWaggle next opens, once the update is ready again. Click it to see why, or read the **Latest version** line in **General > About & Updates**. Close the other process and click **Restart to update** again.

See [Installation](/docs/getting-started/installation) for installing and updating from the command line.

## Turn off usage statistics

**Share anonymous usage statistics and error reports**, under the update channel, is on in released builds. Turning it off stops both and deletes statistics that have not been sent yet. In a Dev build, during an automated test launch, or when `DO_NOT_TRACK`, `PI_TELEMETRY` or `CI` turns statistics off, the switch shows off, you cannot change it, and it says why. Your saved choice applies again once none of those holds. **What is sent** opens [Usage statistics and error reports](/docs/configuration/usage-statistics), which lists every field and the other ways to turn them off.

## Check the command-line tool

The `openwaggle` command comes with the app. On macOS and Linux, opening the packaged app installs or refreshes `~/.local/bin/openwaggle`. On Windows, the installer adds the command. Make sure the install folder is on your shell's `PATH`.

**General** shows a warning if the command is missing, out of date, blocked by another file, or not on `PATH`. There are no install buttons. OpenWaggle never replaces an unrelated file at the command's path, so you have to move that file yourself. An older macOS link straight to the app still works, but run the installer again if you move the app. When you run OpenWaggle from source, use `bun run cli:dev -- <command>`.

## Restart the Session Host

**General > Session Host**, the last group in **General**, has **Restart Session Host**. **Restart** ends the Session Host that runs your sessions on this computer and starts a new one from your current login. With agent runs active, it asks first. The row says when the Session Host is stale, while it restarts, and why a restart failed. Use it when git, GitHub and your accounts stop working on macOS, or when the Session Host stops responding. On Windows and Linux this row is the only place for it in the app. [Restart the Session Host](/docs/configuration/session-recovery#restart-the-session-host) says what a restart stops and what it leaves.

## Change how OpenWaggle looks

**Appearance** changes how things read without touching your code. **Light and dark** at the top sets one Appearance for every OpenWaggle window, pop-outs included. **System** follows your computer and switches when your computer does. The line under the setting says whether that is light or dark right now. **Light** and **Dark** stay the same whatever your computer is set to. A new install starts on **System**. If you used OpenWaggle before this setting existed, it stays on **Dark** until you choose otherwise.

![Settings > Appearance in light, with Light chosen under Light and dark and the syntax profiles below](/screenshots/settings-appearance-light.png)

Everything with colors of its own follows the Appearance. Code, Markdown, diffs and search use the syntax theme you picked for it under **Color and syntax**, which is Light+ in light and Dark+ in dark until you pick others. The terminal, Mermaid diagrams, charts, inline visualizations and extension pages follow it too, and so does a preview tab whose page appearance is **System** in **Settings > Browser**.

![The same section in dark, with Dark chosen](/screenshots/settings-appearance-dark.png)

Pick syntax themes for light, dark and high-contrast appearances. **Color and syntax** opens on the profile for the Appearance on screen. Click another profile to edit it. Set terminal colors and choose fonts and sizes for the interface, documents, code and the terminal. **Diff layout** switches between **Unified** and **Side by side**, and **Wrap long lines** stops sideways scrolling in diffs. The diff panel's own controls change the same two settings. **Use git host avatars as project icons** lets a project with no icon of its own show its GitHub owner's avatar, and turning it off stops OpenWaggle asking github.com for any. See [Project icons](/docs/using-openwaggle/sidebar#project-icons). **Reduce motion** keeps animation to a minimum instead of following your operating system. These choices apply in every project, and no project file can change them.

## Set up the preview browser

In **Browser**, **Let agents open and drive the preview browser** decides whether agents get the browser tools at all. It is separate from where links open.

**New preview tabs use** picks the browser profile new tabs start with. **Default** and the profiles you add keep cookies and site data. **Incognito** keeps them only in memory. Before you let an agent use a profile, check what the logins you imported into it allow. The other defaults are **Viewport**, **Zoom**, **Appearance**, **Recording** and **Show agent-opened previews**. See [Browser preview](/docs/developer-workflow/browser-preview) and [Security and privacy](/docs/configuration/security-privacy).

## Set up web search

**Web search** turns the agent's web search on or off for every session, and chooses where searches go. Under **Search with**, **Automatic** uses OpenAI's search when the session's model runs on a ChatGPT sign-in, and otherwise Exa, then DuckDuckGo when Exa is at its limit or down. Pick another service, or add a key with **Add key**. **Advanced** holds the order **Automatic** tries services in, your own search service, PDFs, GitHub links, video and summaries. See [Web search](/docs/using-openwaggle/web-search).

## Save project commands and shortcuts

**Project actions** saves commands such as tests and builds, or a dev server that keeps running, and sets up what runs when OpenWaggle creates a worktree. You start actions from **Project Actions** on the right panel rail. See [Project actions](/docs/configuration/project-actions).

**Shortcuts** covers both app keyboard shortcuts and project action shortcuts. **Add binding** lets you pick either kind of command. Check the overlap warning before you take a shortcut that something else already uses. See [Keyboard shortcuts](/docs/getting-started/keyboard-shortcuts).

## Clean up worktrees

**Worktrees** lists the session worktrees of every project, how much space each takes, and which ones you can remove. Removing a worktree deletes its folder, including ignored files such as `.env` and `node_modules`. Its branch is always kept.

**Creation & branches** sets how new worktrees start. **New Sessions run in** sets where new sessions work. **Current checkout**, the default, edits the project folder you opened. **A new worktree** gives the session its own Git checkout. **Start new worktrees from remote by default** fetches the base branch's tracked remote tip before creating each new worktree, falling back to the local branch when offline. **Fast worktree checkout** uses APFS copy-on-write cloning on macOS and keeps a pre-warmed clean worktree ready so new worktrees start faster, falling back to standard Git checkout when unavailable. **Branch naming** chooses how new worktree branches are named from your opening message (**Prefix + prompt** with a configurable **Branch prefix**, **Custom instructions**, or **Off (session ID)**). **Worktrees folder** chooses where OpenWaggle stores new managed worktrees (default `~/.openwaggle/worktrees`). You can override the workspace, base branch, remote toggle, or branch name for one session before its first message. See [Reviewing changes and Git](/docs/developer-workflow/git-integration).

![Settings > Worktrees showing Creation & branches, storage summary, automatic removal, and two worktrees in use](/screenshots/settings-worktrees.png)

The storage card adds up the space each worktree would free. OpenWaggle measures sizes in the background, and each shows **Measuring…** until it arrives. They are estimates. Files shared with another folder, such as a pnpm package store, do not count, because removing the worktree would not free them. **Free about X** removes every worktree in **Safe to remove** after one confirmation that lists them.

OpenWaggle sorts worktrees into three groups:

- **Safe to remove** holds worktrees whose every change is committed and pushed to a remote, and that no open session uses. **Remove** asks once more in the row, then removes it.
- **Needs a decision** holds worktrees with uncommitted changes or commits that are on no remote, worktrees whose submodules hold work, worktrees made outside OpenWaggle, and worktrees that you locked with Git, whose cleanup failed, or whose state Git could not report. A submodule at any depth holds work when it has uncommitted changes, a stash, commits you made that are not on its remote's branches, worktrees of its own, a rebase, merge or bisect in progress, or edits in files marked skip-worktree or assume-unchanged. Only a remote on another computer counts: when a submodule's remote is a folder on this computer, or this computer through `localhost`, every commit in it counts as yours, so the worktree always needs a decision. OpenWaggle checks where a remote points now: a commit fetched while the remote pointed at a folder on this computer is treated as being on the remote once the remote points at another computer, so removing the worktree can delete it if the folder dropped it. A worktree also needs a decision when it still keeps the repository of a submodule that is no longer checked out, when a submodule's folder holds files but no checkout, or when its submodules could not be checked. Any worktree, with or without submodules, needs a decision when a folder it tracks or ignores holds a Git repository of its own, or when another worktree of the project is inside it, because removing the worktree would delete that repository and its commits, or that worktree and its uncommitted changes. **Discard & remove** or **Remove** opens a confirmation that says what you would lose.
- **In use** holds worktrees that an open session, a run, a terminal or a project action uses. This group starts collapsed. **Archive & remove** archives every session in the worktree and then removes it, and the confirmation names each session. It never throws away uncommitted changes. A worktree that has some offers **Archive Sessions** instead, which archives the sessions and keeps the worktree. While it still has changes it is listed under **Needs a decision**, where **Discard & remove** is a separate step. **Archive & remove** is not available while a run, terminal or action uses the worktree, and the row says which.

Worktrees that OpenWaggle manages appear for every project. Worktrees made outside OpenWaggle appear only for the project you opened, under **Needs a decision** unless something uses them, because removing one also deletes ignored files such as `.env` that OpenWaggle cannot bring back. A worktree in OpenWaggle's worktree folder that this OpenWaggle profile has no record of, for example one a development build made, reads **Not recorded by this OpenWaggle profile** and also needs a decision. A managed worktree that no session uses reads **No Session uses this worktree**, and you can only remove it by hand. Use the project picker and search to narrow a long list.

Archiving a session keeps its worktree, so restoring the session is instant. If you remove an archived session's worktree and restore the session later, its next message offers to recreate the worktree from the kept branch or to continue in the current checkout.

OpenWaggle locks each session worktree in Git, so `git worktree remove` and `git worktree prune` refuse it, whether an agent, a script or you in a terminal runs them. Git prints the reason, which starts with `OpenWaggle:`. Removing a worktree here, or with the rule below, takes that lock off first. This page does not count OpenWaggle's lock as a lock. A worktree you locked yourself still needs a decision. Agents remove worktrees with the `hive` tool's `worktree_remove`, which removes only worktrees under **Safe to remove**. See [Manage worktrees](/docs/reference/hive#manage-worktrees).

### Remove worktrees automatically

**Remove worktrees of archived Sessions automatically** is off until you turn it on. Then OpenWaggle removes a managed worktree, in every project, once every session in it has been archived for the number of days you choose under **After archiving for**: 7, 14, 30, 60 or 90, with 30 to start. It checks when the app starts and about once a day after that. It never removes a worktree with uncommitted changes, commits on no remote, submodule work from the list above, a failed cleanup or a lock you set. Those stay under **Needs a decision** with the reason. The line beside the setting shows what it would remove right now.

The card shows when the rule last checked, and the last time it removed something, with each session and its kept branch. The rule measures each worktree just before removing it, so it can tell you how much space it freed. After it removes something, the next time you open the app you see one notice with a **View** button that opens this page.

### When removal fails

OpenWaggle checks each removal again just before it runs, so it keeps a worktree that came into use after the list loaded. If cleanup fails, the worktree stays in the list with its output and **Retry cleanup**. **Delete anyway** skips cleanup, which can leave outside resources behind, such as a temporary database. **Force remove** also removes worktrees with changes or a lock and can throw away uncommitted work. Save anything you need before you use it.

<a id="logs"></a>

## Find logs and app data

When something goes wrong, the log files are the first place to look. Review them for secrets and private project details before you share them. When agent work fails, the error display can open the logs folder for you. [Data and file locations](/docs/reference/data-locations#logs) lists where OpenWaggle keeps its logs, session database and worktrees on each platform, and [Configuration files](/docs/reference/configuration-files) lists every file it reads settings from.
