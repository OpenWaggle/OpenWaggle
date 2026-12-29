---
title: "Data and file locations"
description: "Where OpenWaggle keeps its data, logs, worktrees, sessions and temporary files on each platform."
section: "Reference"
kind: "reference"
---

This page lists where OpenWaggle and Pi keep their files on macOS, Windows and Linux. For the format of each configuration file, such as `settings.json`, `mcp.json`, `auth.json` or `models.json`, see [Configuration files](/docs/reference/configuration-files). In the paths below, `~` is your home folder, `%USERPROFILE%` on Windows.

## App data folder

The app data folder holds the session database, app settings, logs and the other files in [What is in the app data folder](#what-is-in-the-app-data-folder).

| Platform | Location |
| --- | --- |
| macOS | `~/Library/Application Support/openwaggle/` |
| Windows | `%APPDATA%\openwaggle\` |
| Linux | `$XDG_CONFIG_HOME/openwaggle/` when `XDG_CONFIG_HOME` is an absolute path, and `~/.config/openwaggle/` otherwise |

On Linux, the desktop app reads `XDG_CONFIG_HOME` from the environment it was launched with. A value that only your login shell sets reaches the terminals and tools the app runs, but it does not move this folder. See [Where the desktop app gets its environment](/docs/reference/environment-variables#where-the-desktop-app-gets-its-environment).

Every released channel, Stable, Beta, RC and Alpha, uses the same folder. A Dev build, such as one you run from a source checkout, uses its own folder beside it, named `OpenWaggle Dev (<branch>)`, so it never reads or changes your installed app's sessions, settings or credentials.

Set `OPENWAGGLE_USER_DATA_DIR` to use another folder. The desktop app, the Session Host and the `openwaggle` command all read it. See [Environment variables](/docs/reference/environment-variables#app-and-cli).

## What is in the app data folder

| Path | Contents |
| --- | --- |
| `session-host/session-host.sqlite` | The session database: sessions, transcripts, the session tree, app settings, pinned sessions and their order, Hives, delegations, scheduled tasks, the review drafts of the **Pull requests** page, and each project's private project actions and overrides |
| `session-host/pre-cutover-openwaggle.sqlite` | The recovery copy kept when an upgrade migrated an older `openwaggle.db`. See [Recover an older session database](/docs/configuration/session-recovery#recover-an-older-session-database) |
| `session-host/` | Also the Session Host's ownership files and its socket. See [The Session Host's socket](#the-session-hosts-socket) |
| `session-host/host-launch.pid` | While OpenWaggle starts the Session Host, the ID of the process starting it, so a command started at the same time waits for that Session Host instead of starting another. OpenWaggle removes it once the Session Host answers |
| `session-host/session-host.sqlite.process.json` | While the Session Host runs, its process ID, when that process started, and its instance ID. `openwaggle host restart` reads it to make sure the process it ends is this Session Host. The Session Host removes it when it exits |
| `session-host/tool-process-groups/` | macOS and Linux. One small file for each process group the Session Host has running: the shell of a `bash` tool call, a command the Session Host runs detached for itself (such as an extension build or a browser download), or an MCP server it started. The Session Host removes the file when the group ends. If a Session Host exits first, the next one stops those processes and removes the file. See [session recovery](/docs/configuration/session-recovery) |
| `session-host/authorization-grants.json` | The approvals you saved on this computer with **Always allow** for pull request changes. Revoke them in **Settings > Permissions** |
| `session-host/profile-credentials/` | Access profile credentials, one `<ID>.host-credential` file each, encrypted with the key in `session-host/secrets/` |
| `session-host/secrets/host-secret-key.bin` | The key the Session Host encrypts MCP secrets, MCP sign-ins, web search keys, saved source control tokens and access profile credentials with. The Session Host makes it on first use. Without it those files cannot be read, so back it up with them |
| `logs/` | Log files on Windows and Linux, and on macOS when `OPENWAGGLE_USER_DATA_DIR` is set. See [Logs](#logs) |
| `mcp/` | MCP secrets in `vault.host.json` and MCP sign-ins in `oauth-states.host.json`, encrypted with the key in `session-host/secrets/`, and the tool catalogs of your MCP servers |
| `web-search-keys.host.json` | The keys you added in **Settings > Web search**, encrypted with the key in `session-host/secrets/` |
| `source-control-tokens.host.json` | The GitHub tokens you saved in **Settings > Connections > Source control**, encrypted with the key in `session-host/secrets/` |
| `keychain-secret-move.json` | Which files an older version encrypted with the system keychain the desktop app has moved to the Session Host's key. See [Secrets from older versions](#secrets-from-older-versions) |
| `legacy-session-writer.lock` | Only while a Session Host started without the desktop app moves an older session database into place: the process ID of that Session Host |
| `trash\` | Windows only. Files and chats that a Session Host started without the desktop app deleted, since it cannot reach the Recycle Bin |
| `extensions/<extension ID>/` | Global extension packages. See [Build an extension](/docs/extending/openwaggle-extensions) |
| `visualizations/<session ID>/` | The HTML of each session's inline visualizations |
| `session-resources/` | Copies of files and images listed in a session's **Sources & outputs** |
| `browser-preview-artifacts/` | Screenshots, recordings and annotations from the browser preview |
| `temp-attachments/` | Temporary copies of attachments and prompt files |
| `terminal-logs/` | Recent terminal scrollback, at most 5,000 lines and 10 MiB per terminal |
| `action-logs/` | Output of project actions |
| `preparation/` | Worktree setup and other preparation state, for each workspace |
| `worktree-removal/` | A record of the last 20 automatic worktree removals |
| `host-browser/` | The headless browser the Session Host downloads the first time an agent uses the browser with no desktop app open, about 100 MB. See [When the desktop app is not open](/docs/developer-workflow/browser-preview#when-the-desktop-app-is-not-open) |
| `models/transformers/` | The speech model for voice input, about 294 MB, downloaded in the background after the app's first start |
| `models/session-embedding/<revision>/` | The session search model, about 135 MB, downloaded on first use. Each file is checked against its pinned SHA-256 hash when it is downloaded. Each model revision has its own folder |
| `syntax-resources/` | Syntax themes and grammars you imported in **Settings > Appearance** |
| `memory/` | Your notes, unless you chose another folder on the **Memory** page. See [Memory notes](#memory-notes) |
| `usage-statistics/` | Usage statistics recorded today and not yet sent. See [When statistics are sent](/docs/configuration/usage-statistics#when-statistics-are-sent). Also `last-known-setting.json`, the **Share anonymous usage statistics and error reports** value the Session Host last loaded. See [Error reports](/docs/configuration/usage-statistics#error-reports) |
| `session-data/` | The window's browser profile: local storage, cookies and cache |
| `session-host-appimage/` | Linux AppImage only. The Session Host's record of its own mount of the AppImage. Without FUSE it holds an unpacked copy of the app instead. OpenWaggle removes it when the Session Host stops, clears what a killed Session Host left at the next start, and removes the folder with `openwaggle uninstall --desktop` |
| `appearance.json` | The Appearance chosen in **Settings > Appearance**, so the next launch opens its windows in it before settings load |
| `shell-environment.json` | The environment read from your login shell at the last launch, so the next launch starts faster |

The sidebar's sort order, which projects are collapsed, the order of **Projects** and **Chats**, the height of **Chats**, the order of the pages, whether **Pages** is folded, each section's row layout and display preferences, and the **Pinned** section's sort live in the window's local storage under `session-data/`, so OpenWaggle remembers them between launches. Pinned sessions and their dragged order are in the session database. OpenWaggle does not remember a search or a state chip, so the app never opens on an old search.

Older versions kept `openwaggle.db` and `session-host.sqlite` at the top of the folder. Current versions write neither.

On macOS and Linux only your user account can read the `session-host/secrets/` folder: the folder's mode is `0700` and each file's `0600`. On Windows they keep the permissions of the app data folder in `%APPDATA%`, which give access to your account, administrators and the system account.

### Secrets from older versions

Older versions encrypted MCP secrets, MCP sign-ins, web search keys and access profile credentials with the system keychain, in `mcp/vault.json`, `mcp/oauth-states.json`, `web-search-keys.json` and `session-host/profile-credentials/<ID>.credential`. When the desktop app first connects to its Session Host, it reads those files with the keychain and hands the values to the Session Host, which saves them under the new names above. `keychain-secret-move.json` records each file it moved, so a move cut short continues at the next launch.

The old files stay as they are for one release, so an older version you go back to still reads them. A value you change in that older version moves again when you return, unless you changed the same value in the current version since. The release after that deletes them. A value the keychain cannot open shows **Saved by an older version of OpenWaggle; enter it again.** in Settings.

The session database is not a full backup. Provider credentials live in Pi's `auth.json`, in environment variables or in custom provider configuration, and your project files live in your project and its worktrees.

## Logs

| Platform | Desktop app log | Session Host log |
| --- | --- | --- |
| macOS | `~/Library/Logs/openwaggle/` | `~/Library/Logs/openwaggle/` |
| Windows | `logs\` in the app data folder | `logs\` in the app data folder |
| Linux | `logs/` in the app data folder | `logs/` in the app data folder |

The desktop app writes `openwaggle-YYYY-MM-DD.log` and the Session Host writes `openwaggle-host-YYYY-MM-DD.log`. Each line starts with its time in UTC, such as `16:54:22.855Z`, and the date in the file name is the UTC date too. With `OPENWAGGLE_USER_DATA_DIR` set to a folder other than the default one, both logs go to `logs/` in that folder. On macOS, earlier 1.0.0 betas from 1.0.0-beta.14 on wrote the Session Host log to `~/Library/Application Support/openwaggle/logs/` instead, so look there for older Session Host logs.

When agent work fails, the error display can open the desktop app's log folder. Review logs for secrets and private project details before you share them.

## Pi agent folder

Pi, the agent engine inside OpenWaggle, keeps its files in `~/.pi/agent/`, or in the folder `PI_CODING_AGENT_DIR` names. The `pi` command uses the same folder, so both share credentials, models and sessions.

| Path | Contents |
| --- | --- |
| `auth.json` | Provider API keys and sign-ins saved through Pi. Plain JSON, so protect it as a secret file |
| `models.json` | Custom providers and models |
| `settings.json` | Pi's settings |
| `mcp.json` | Pi's MCP servers for all projects |
| `waggle.json` | Your Waggle pairs in the `sequential` section, which `pi` writes (OpenWaggle reads it and never writes it), and any `parallel` section you keep for Pi |
| `parallel-waggle.json` | Your Parallel Waggle lineups and **Running and fusing** defaults as an earlier beta saved them. OpenWaggle reads it below `waggle.json` and never writes it |
| `waggle-presets.json` | Your Waggle pairs as earlier versions saved them. OpenWaggle and `pi` read it, only while `waggle.json` in the same folder has no `sequential` section, and never write it |
| `sessions/` | Pi session files, one folder per working directory |
| `web-search-cache/` | The pages [web search](/docs/using-openwaggle/web-search) read, so the agent can go back to a long page. It uses a page for an hour, and deletes older pages when a session starts or when it reads another page. Only your user account can read them |
| `duckduckgo-cooldown.json` | The time until which web search leaves DuckDuckGo alone after a robot check. Only your user account can read it |

The Waggle files here are shared with OpenWaggle only by `@openwaggle/pi-waggle` 0.3 and later. Version 0.2.x does not read `~/.openwaggle/waggle.json`, and after 0.3 has copied `waggle-presets.json` into `waggle.json`, a pair 0.2.x saves to `waggle-presets.json` is ignored.

Without `PI_CODING_AGENT_DIR`, two things move the last two rows. If `XDG_CONFIG_HOME` is set in the Session Host's environment, they are in `$XDG_CONFIG_HOME/pi/`. Whichever folder that leaves, if it has no `web-search.json` for the `pi-web-access` package and `~/.pi/` has one, they are in `~/.pi/`. `PI_WEB_ACCESS_CACHE_ROOT` moves `web-search-cache/` alone, into the folder it names.

Session files move to the folder named by `PI_CODING_AGENT_SESSION_DIR`, or by the `sessionDir` setting in the project's `.pi/settings.json` or Pi's global `settings.json`. OpenWaggle stores its new sessions there too, so `pi --resume` finds them. See [Pi runtime](/docs/developer-workflow/pi-runtime).

## OpenWaggle home folder

`~/.openwaggle/` holds files that every OpenWaggle build shares.

| Path | Contents |
| --- | --- |
| `mcp.json` | OpenWaggle's MCP servers for all projects |
| `waggle.json` | Your Waggle pairs, Parallel Waggle lineups, **Running and fusing** defaults and default lineup. The **Waggle Mode** page writes it, and `pi` reads its `sequential` section without writing the file |
| `mcp/` | The MCP Registry cache, backups of `mcp.json`, and `mcp.log` |
| `agents/` | Your agent definitions |
| `worktrees/` | Managed worktrees. See [Managed worktrees](#managed-worktrees) |
| `chats/` | One folder for each chat. See [Chat folders](#chat-folders) |
| `cache/tesseract/` | The text-recognition cache for image attachments |

`pi` reads `waggle.json` here only from `@openwaggle/pi-waggle` 0.3 and later. Version 0.2.x ignores it.

## Standalone Linux Session Host

| Path | Contents |
| --- | --- |
| `~/.local/lib/openwaggle/host/<version>/` | Extracted standalone Linux Session Host tarball (`bin/openwaggle`, `node/`, `app/`, `openwaggle-docs/`, `extensions-directory.json`, `THIRD_PARTY_NOTICES.md`) |
| `~/.local/lib/openwaggle/host/current` | Symlink to the active version folder |
| `~/.local/lib/openwaggle/desktop-host-service.sh` | Runner script created when `openwaggle-host.service` runs the desktop AppImage's Session Host |
| `~/.local/state/openwaggle/session-host-appimage/` | Without FUSE, the unpacked copy of the desktop AppImage that `openwaggle-host.service` runs, under `$XDG_STATE_HOME` when it is set to an absolute path. OpenWaggle removes the copy when the service stops. A service that was killed leaves its copy, which the next start of the service clears, and `openwaggle uninstall --desktop` removes the folder |
| `~/.local/bin/openwaggle` | Managed command shim pointing at the active install |
| `$XDG_CONFIG_HOME/systemd/user/openwaggle-host.service` | Systemd user unit, in `~/.config/systemd/user/` unless `XDG_CONFIG_HOME` is set to an absolute path |

The standalone Session Host uses the same Linux app data folder (`~/.config/openwaggle/` by default) as the desktop app. The desktop app, the standalone Session Host, `openwaggle setup` and `openwaggle uninstall` all use `$XDG_CONFIG_HOME/openwaggle/` only when `XDG_CONFIG_HOME` is set to an absolute path. See [Environment variables](/docs/reference/environment-variables#app-and-cli).

## Managed worktrees

OpenWaggle creates each managed worktree outside your project, under your configured **Worktrees folder** in **Settings > Worktrees** (`~/.openwaggle/worktrees` by default), at `<worktrees folder>/<project folder name>/<slug>-<short ID>`. By default, OpenWaggle names the branch `<prefix>/<slug>` from your opening message (with `ow` as the prefix), or `ow/session-<workspace ID>` when **Branch naming** is set to **Off (session ID)**. The workspace ID can differ from the session ID, and several sessions can share one workspace. Existing worktrees keep the folders and branch names they were created with, so check **Session Summary > Workspace** for a session's real path and branch. See [Projects and worktrees](/docs/developer-workflow/projects-and-worktrees).

## Chat folders

OpenWaggle creates a folder for each [chat](/docs/using-openwaggle/chats) when you send its first message, at `~/.openwaggle/chats/<date>-<first words>-<code>`, such as `2026-12-04-split-the-rent-bill-3f9a2c1d`. The date is the local date, the words are up to six from the first message, and the code is the start of the session ID. The name never changes. The words keep only the letters a to z, without accents, and the digits. A first message with none of them, such as one that is only attachments or is written in another script, gets `chat` in their place, as in `2026-12-04-chat-3f9a2c1d`. On macOS and Linux, each chat's folder, and the `chats` folder when OpenWaggle creates it, can be opened only by your user account. The folder holds copies of the files you attach in the chat and the files the agent makes there.

Archiving a chat keeps its folder. Deleting the chat moves the folder to the Trash, or the Recycle Bin on Windows, and so does deleting a session you moved from a chat to a project. A chat's workers work in the same folder and never delete it. Pi's session file for a chat is in Pi's `sessions/` folder, under the chat's folder as its working directory.

## Memory notes

[Memory](/docs/using-openwaggle/memory) keeps your Personal notes in `memory/personal/` in the app data folder:

| Platform | Location |
| --- | --- |
| macOS | `~/Library/Application Support/openwaggle/memory/personal/` |
| Windows | `%APPDATA%\openwaggle\memory\personal\` |
| Linux | `memory/personal/` in the [app data folder](#app-data-folder), `~/.config/openwaggle/memory/personal/` by default |

Notes about a project, which come in a later version, go in `memory/projects/<project>-<hash>/` beside it. `<project>` is the project folder's name in lowercase, with every run of other characters than a to z and digits turned into `-`, up to 40 characters. `<hash>` is the first 16 hexadecimal digits of the SHA-256 of the project's full path, so two projects with the same name never share notes.

OpenWaggle creates a default folder the first time it saves a note there. **Change folder…** on the [**Memory** page](/docs/using-openwaggle/sidebar#open-a-page) points your Personal notes at another folder, which must already exist. OpenWaggle never moves notes between folders.

Each folder holds one Markdown file per note, named by the note's ID, which starts with `n_`. The note's fields are in the file's YAML frontmatter. `index.md` lists the notes, and `log.md` names each change by note ID only, so a corrected or removed note leaves none of its text behind. Comb, the built-in notes store, writes `index.md` and `log.md` only in a folder it made or one that had neither file, so a notes vault's own files stay as they were.

The Session Host keeps a few Memory records of its own in `session-host/`, never in a notes folder: `memory-seen-notes/`, the notes each session was shown, `memory-activity.json`, the counts of the last 30 days on the **Memory** page, by note ID, `memory-replaced-notes.json`, the IDs of notes a correction replaced, and `environment-identity.json`, a random ID each note records as the computer that saved it.

## Temporary files

Each session gets a private scratch folder for temporary files, and an evidence folder for screenshots and other files an agent shows you or another session.

| Folder | Location |
| --- | --- |
| Scratch | `<temp>/ow-scratch-<user ID>/<profile>/<session>/` |
| Evidence | `<temp>/ow-scratch-<user ID>/<profile>/evidence/<session>/` |

`<temp>` is your temporary folder. On macOS and Linux it is `/tmp` when a path under your own temporary folder would be too long for a Unix socket, which is usual on macOS. On Windows it is `%TEMP%`, and the folder is named `ow-scratch` without a user ID. `<profile>` is a short code for the app data folder, so two profiles never share these folders. `<session>` is a short code for the session.

OpenWaggle points `TMPDIR`, `TMP` and `TEMP` at the scratch folder for the agent's shell tools, and `OPENWAGGLE_EVIDENCE_DIR` at the evidence folder. It deletes the scratch folder when you archive or delete the session. It keeps the evidence folder after archiving, and removes it once nothing has been added to it for a week. See [Hives and sessions](/docs/using-openwaggle/hives-and-sessions).

[Web search](/docs/using-openwaggle/web-search) writes the text of PDFs it reads to `pi-web-pdf/`, and clones GitHub repositories into `pi-github-repos/`, both in the Session Host's temporary folder: `$TMPDIR` or `/tmp` on macOS and Linux, `%TEMP%` on Windows. Only your user account can read the PDF text and the clones. If another user of the computer already has a `pi-web-pdf` folder there, OpenWaggle writes the PDF text to a folder named `pi-web-pdf-` and a random ending instead. If another user already has a `pi-github-repos` folder there, OpenWaggle does not clone, and reads the repository from GitHub without a local copy.

## The Session Host's socket

The desktop app and the `openwaggle` command reach the Session Host through a local socket.

| Case | Location |
| --- | --- |
| macOS, Linux | `session-host/host.sock` in the app data folder |
| Long path | `owsh-<hash>/host.sock` in your temporary folder, or in `/tmp` when that path is also too long |
| Windows | A named pipe, `\\.\pipe\openwaggle-<code>-session-host` |

On macOS and Linux, the socket moves out of the app data folder when its path there would be longer than 100 bytes, which keeps it under the Unix socket path limit (104 bytes on macOS). `<hash>` comes from the app data folder's path, so each profile gets its own socket. On Windows, `<code>` is a random code that OpenWaggle keeps in `session-host/endpoint.capability`, readable only by your user account.

## Startup cache

OpenWaggle keeps compiled code between launches so the app starts faster. AppImage builds on Linux keep none.

| Platform | Location |
| --- | --- |
| macOS | `~/Library/Caches/OpenWaggle/compile-cache/<channel>/` |
| Windows | `%LOCALAPPDATA%\OpenWaggle\Cache\compile-cache\<channel>\` |
| Linux | `$XDG_CACHE_HOME/openwaggle/compile-cache/<channel>/`, which is `~/.cache/openwaggle/compile-cache/<channel>/` when `XDG_CACHE_HOME` is not set |

## Installed files

| Platform | App | `openwaggle` command |
| --- | --- | --- |
| macOS | `/Applications/OpenWaggle.app`, or the folder `OPENWAGGLE_APPLICATIONS_DIR` names when you install with the script | `~/.local/bin/openwaggle` |
| Linux | `~/.local/lib/openwaggle/OpenWaggle.AppImage`, with a desktop entry in `~/.local/share/applications/openwaggle.desktop` | `~/.local/bin/openwaggle` |
| Windows | Where the installer puts it | Registered by the installer |

A Homebrew install uses the same `/Applications/OpenWaggle.app`. The app writes `~/.local/bin/openwaggle` when it opens, whichever way you installed it, so Homebrew never installs a command of its own. See [Homebrew uninstall](#homebrew-uninstall).

The install script saves an update channel in `install-update-channel`, in `~/Library/Application Support/openwaggle/` on macOS. On Linux it is in `$XDG_CONFIG_HOME/openwaggle/` when `XDG_CONFIG_HOME` is an absolute path, and in `~/.config/openwaggle/` otherwise. It saves the channel `OPENWAGGLE_CHANNEL` names, or the default when there is no installed channel to keep. A re-run that keeps the installed app's channel writes nothing. See [Installation](/docs/getting-started/installation).

## Homebrew uninstall

`brew uninstall openwaggle` removes `/Applications/OpenWaggle.app` and no other file. `brew uninstall --zap openwaggle` also removes these paths:

| Path | Contents |
| --- | --- |
| `~/Library/Application Support/openwaggle/` | The [app data folder](#app-data-folder): the session database, settings and the rest of [What is in the app data folder](#what-is-in-the-app-data-folder) |
| `~/Library/Logs/openwaggle/` | [Logs](#logs) |
| `~/Library/Caches/OpenWaggle/` | The [startup cache](#startup-cache) |
| `~/Library/Caches/openwaggle-updater/` | Updates the app downloaded |
| `~/Library/Caches/com.openwaggle.app/` | The macOS update installer's download cache |
| `~/Library/Caches/com.openwaggle.app.ShipIt/` | The macOS update installer's state and logs |
| `~/Library/Preferences/com.openwaggle.app.plist` | The app's macOS preferences |
| `~/Library/Saved Application State/com.openwaggle.app.savedState/` | Saved window state |
| `~/Library/HTTPStorages/com.openwaggle.app/` | The app's HTTP storage |
| `~/.openwaggle/cache/` | The text-recognition cache |
| `~/.local/bin/openwaggle` | The `openwaggle` command, only when OpenWaggle wrote it. Another program at that path stays |

`--zap` keeps these:

| Path | Why it stays |
| --- | --- |
| `~/.openwaggle/worktrees/` | A managed worktree can hold changes you haven't committed |
| `~/.openwaggle/chats/` | The files you attached and the agent made in chats |
| `~/.openwaggle/agents/` | Agent definitions you wrote |
| `~/.openwaggle/mcp.json` | MCP servers you added |
| `~/.openwaggle/mcp/` | The MCP Registry cache, backups of `mcp.json`, and `mcp.log` |
| `~/.pi/` | The `pi` command shares it. Pi's session files keep each session's transcript |

`--zap` removes only the paths in the first table. An app data folder you set with `OPENWAGGLE_USER_DATA_DIR` stays, and so does a Dev build's folder. See [Uninstall with Homebrew](/docs/getting-started/installation#uninstall-with-homebrew).

## Project folders

A project can hold OpenWaggle and Pi files of its own, such as `.openwaggle/settings.json`, `.openwaggle/actions.json`, `.openwaggle/mcp.json`, `.openwaggle/agents/`, `.openwaggle/waggle.json`, `.pi/mcp.json` and `.pi/waggle.json`. [Configuration files](/docs/reference/configuration-files) lists each one.
