---
title: "Environment variables"
description: "Every environment variable OpenWaggle, its command line and its install script read, and the ones it sets for the commands it runs."
section: "Reference"
kind: "reference"
---

This page lists every environment variable that OpenWaggle, the `openwaggle` command and the install script read, and the variables OpenWaggle sets for the commands it starts. A variable reaches only the process started with it and the processes that one starts.

## Where the desktop app gets its environment

An app opened from the Dock, the Start menu or a desktop launcher does not see variables exported in your shell profile. At launch, the desktop app reads only these from your login shell:

| Group | Variables | When the app takes them |
| --- | --- | --- |
| Path | `PATH` | On every platform, merged with the app's own. On Windows it comes from PowerShell with and without your profile, plus common tool folders |
| Sockets and folders | `SSH_AUTH_SOCK`, `DISPLAY`, `WAYLAND_DISPLAY`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_RUNTIME_DIR` | macOS and Linux, when the app has none. On Linux, `XDG_CONFIG_HOME` and `XDG_DATA_HOME` only when they are absolute paths |
| Homebrew | `HOMEBREW_PREFIX`, `HOMEBREW_CELLAR`, `HOMEBREW_REPOSITORY` | macOS and Linux, when the app has none |
| Desktop session | `DBUS_SESSION_BUS_ADDRESS`, `XDG_CURRENT_DESKTOP`, `XDG_SESSION_DESKTOP`, `XDG_SESSION_TYPE` | macOS and Linux |
| Locale | `LANG`, `LC_ALL`, `LC_CTYPE` | macOS, when the app has none of them. With none set anywhere, the app uses `LC_CTYPE=en_US.UTF-8` |
| Proxy | `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, and their lowercase forms | macOS and Linux, when the app has none |
| fnm | `FNM_DIR`, `FNM_MULTISHELL_PATH` | Windows, when the app has none |

On Linux, the app data folder comes from the `XDG_CONFIG_HOME` the desktop app was launched with. A value that only your login shell sets reaches the terminals and tools the app runs, but it does not move the app data folder.

Any other variable, such as `DO_NOT_TRACK` or a provider API key, reaches the desktop app only if it was in the app's own environment when it started. Values in MCP server files written as `${NAME}` are an exception. OpenWaggle reads them from your login shell. See [MCP](/docs/configuration/mcp).

The Session Host that the desktop app starts keeps the app's environment. A Session Host that an `openwaggle` command starts keeps that command's environment. On Linux, the `openwaggle` command that comes with the desktop app is an exception. Like the app, it removes an empty or relative `XDG_CONFIG_HOME`, `XDG_DATA_HOME` or `XDG_CACHE_HOME` as it starts, so the Session Host it starts does not get one. A Session Host that is already running keeps its own.

## Usage statistics

Any one of these turns off usage statistics and error reports for the process. [Turn them off](/docs/configuration/usage-statistics#turn-them-off) explains how they combine with the Settings switch.

| Variable | Turns statistics off when | Default |
| --- | --- | --- |
| `DO_NOT_TRACK` | Set to anything other than empty, `0`, `false`, `no` or `off`, in any case | Not set |
| `PI_TELEMETRY` | Set to anything other than `1`, `true` or `yes` (`true` and `yes` in any case), even an empty value. Also removes Pi's provider labels. Pi stopped reading it in Pi 1.7.0, and OpenWaggle still does | Not set |
| `CI` | Set to anything other than empty, `0`, `false`, `no` or `off`, in any case. CI services set it | Not set |
| `OPENWAGGLE_AUTOMATION` | Set to `1`, which marks an automated test launch. It also stops the app and its Session Host from opening dialogs or browser windows | Not set |

## App and CLI

| Variable | What it does | Default |
| --- | --- | --- |
| `OPENWAGGLE_USER_DATA_DIR` | Uses this folder as the app data folder, for the desktop app, the Session Host and the `openwaggle` command. Logs go to its `logs/` folder | The platform's [app data folder](/docs/reference/data-locations#app-data-folder) |
| `OPENWAGGLE_LOG_LEVEL` | Lowest level written to the logs: `debug`, `info`, `warn` or `error`. The Session Host the app starts gets the same level | `info` |
| `OPENWAGGLE_PROFILE` | Runs `openwaggle` commands as this named access profile, like `--profile`. See [Hive CLI](/docs/developer-workflow/hive-cli#restricted-external-agent-profiles) | Not set, so commands run as you |
| `OPENWAGGLE_PROFILE_CREDENTIAL_FILE` | Reads the access profile's credential from this file, like `--profile-credential-file`. Needs `--profile` or `OPENWAGGLE_PROFILE` | The credential store |
| `OPENWAGGLE_DISABLE_SINGLE_INSTANCE` | Set to `1` to let another copy of the desktop app open while one is running | Not set |
| `OPENWAGGLE_COMPILE_CACHE_DIR` | Keeps the [startup cache](/docs/reference/data-locations#startup-cache) in this folder. Must be an absolute path | The platform's cache folder |
| `OPENWAGGLE_DISABLE_COMPILE_CACHE` | Set to `1` to keep no startup cache. Node's own `NODE_DISABLE_COMPILE_CACHE` works too | Not set |
| `LOCALAPPDATA`, `XDG_CACHE_HOME` | Where the startup cache goes on Windows and Linux | `~\AppData\Local`, `~/.cache` |
| `XDG_CONFIG_HOME` | Where the app data folder goes on Linux | `~/.config` |

On Linux, the standalone Session Host, `openwaggle setup`, `openwaggle uninstall`, the install script and the scripts that start the desktop AppImage's Session Host treat an empty or relative `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME` or `XDG_STATE_HOME` as unset and use the default folder, as the [XDG Base Directory specification](https://specifications.freedesktop.org/basedir-spec/latest/) says. The desktop app does the same for `XDG_CONFIG_HOME`, `XDG_DATA_HOME` and `XDG_CACHE_HOME`. It removes such a value as it starts, so the Session Host, terminals and tools it starts do not get it either.

## Session Host browser

The Session Host reads these when it runs its own headless browser, with no desktop app open. See [When the desktop app is not open](/docs/developer-workflow/browser-preview#when-the-desktop-app-is-not-open).

| Variable | What it does | Default |
| --- | --- | --- |
| `OPENWAGGLE_HOST_BROWSER_SANDBOX` | Set to `0` to run the browser without Chrome's sandbox, where the sandbox cannot start, as in some containers or as root. Set it in the Session Host's environment and restart the Session Host | Not set, so the sandbox is on |
| `PLAYWRIGHT_DOWNLOAD_HOST` | Downloads the browser from this mirror instead of `cdn.playwright.dev`. An `https://` address, or `http://` on the same machine | Not set |
| `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` | The proxy the browser download and the browser go through. See [Network proxy](#network-proxy) | Not set |
| `NODE_EXTRA_CA_CERTS` | A file of extra certificates the browser download trusts, for a proxy that inspects TLS or a mirror with a private certificate | Not set |

Playwright checks only that the browser it downloads has the size the server announced, not a checksum. So the Session Host refuses a plain `http://` mirror on another machine, and the first browser action says why.

## Network proxy

OpenWaggle reads these when no proxy is saved in **Settings** > **Connections** > **Network proxy**. A lowercase variable wins over its uppercase form. See [Use a proxy](/docs/configuration/app-settings#use-a-proxy).

| Variable | What it does | Default |
| --- | --- | --- |
| `HTTPS_PROXY` | The proxy for `https` requests | `HTTP_PROXY` |
| `HTTP_PROXY` | The proxy for `http` requests | Not set, so requests go direct |
| `NO_PROXY` | Hosts reached directly, separated by commas, each with an optional `:port`. `localhost`, `127.0.0.1` and `::1` are always added. A range such as `10.0.0.0/8` applies to update checks and the app's windows, but OpenWaggle's own requests, such as model and MCP requests, ignore it | Loopback only |

A proxy saved in Settings is passed to the commands OpenWaggle starts as all six variables, in both cases, with `NO_PROXY` from your environment plus loopback. Your own values come back when you remove it.

## Pi

Pi, the agent engine inside OpenWaggle, reads these itself. [Pi's environment variables](https://pi.dev/docs/latest/environment-variables) lists the rest, and [Pi providers](https://pi.dev/docs/latest/providers#api-keys) lists the API key variable for each provider.

| Variable | What it does | Default |
| --- | --- | --- |
| `PI_CODING_AGENT_DIR` | Pi's [agent folder](/docs/reference/data-locations#pi-agent-folder), with `auth.json`, `models.json`, `settings.json`, `mcp.json` and Waggle presets | `~/.pi/agent` |
| `PI_CODING_AGENT_SESSION_DIR` | Where Pi session files go. OpenWaggle looks for sessions there and stores its new sessions there | `sessions/` in the agent folder, or Pi's `sessionDir` setting |
| `PI_PACKAGE_DIR` | OpenWaggle always sets this for its own bundled Pi. Terminals and shells it starts get your own value back, or none | Your value, if any |

## Install script

`scripts/install.sh` reads these. Put them before `bash` in the install command, as in `OPENWAGGLE_CHANNEL=beta bash`. See [Installation](/docs/getting-started/installation).

| Variable | What it does | Default |
| --- | --- | --- |
| `OPENWAGGLE_CHANNEL` | Installs the newest release on `stable`, `beta` or `alpha`, and saves that channel for updates | The installed app's channel. On a first install, or when the script can't read the installed app's channel, `stable`, or `beta` while no stable release exists |
| `OPENWAGGLE_RELEASE_TAG` | Installs this exact version once, such as `v1.0.0` or `1.0.0-beta.25`, without changing your saved channel | Not set |
| `OPENWAGGLE_NO_LAUNCH` | Set to `1` to install without opening the app, like `--no-launch` | Not set |
| `OPENWAGGLE_APPLICATIONS_DIR` | macOS only: the folder the app is copied to | `/Applications` |
| `OPENWAGGLE_INSTALL_REPO` | GitHub repository to install from | `OpenWaggle/OpenWaggle` |
| `OPENWAGGLE_RELEASES_API_URL` | Address the script lists releases from | `https://api.github.com/repos/<repository>/releases` |
| `OPENWAGGLE_RELEASE_API_URL` | Address of one release to install, used instead of a channel or tag | Not set |

The script also does not open the app when `CI` is set, over SSH (`SSH_CONNECTION` or `SSH_TTY` set), or on Linux when neither `DISPLAY` nor `WAYLAND_DISPLAY` is set. On Linux it saves the channel under `XDG_CONFIG_HOME` when it is an absolute path, and under `~/.config` otherwise.

## Set for agent shell commands

Commands that the agent runs with its `bash` or `powershell` tool get these, on top of the Session Host's environment.

| Variable | Value |
| --- | --- |
| `TMPDIR`, `TMP`, `TEMP` | The session's private [scratch folder](/docs/reference/data-locations#temporary-files) |
| `OPENWAGGLE_EVIDENCE_DIR` | The session's evidence folder, for files to show you or another session |
| `OPENWAGGLE_HOST_TMPDIR` | The Session Host's own temporary folder. An `openwaggle` command started from the agent's shell uses it for its own temporary files |
| `OPENWAGGLE_PROJECT_ROOT` | The project folder |
| `OPENWAGGLE_WORKTREE_PATH` | The folder the session works in: its worktree, or the project folder |
| `OPENWAGGLE_AGENT_RUN` | `1`. The `openwaggle` command then refuses to act as you, with exit code `4`, unless it names an access profile |
| `GH_TOKEN` | The project's [GitHub credential](/docs/developer-workflow/pull-requests#choose-the-github-credential), when its remote is on github.com or a `*.ghe.com` host |

OpenWaggle does not set `GH_TOKEN` when the shell already has `GH_TOKEN` or `GITHUB_TOKEN`, when its `GH_HOST` names another host, or in a chat. A command's output shows `[redacted]` in place of the token it got.

Pi also sets `PI_SESSION_ID`, `PI_SESSION_FILE`, `PI_PROVIDER`, `PI_MODEL` and `PI_REASONING_LEVEL` for these commands.

## Set for project actions and terminals

| Where | Variables |
| --- | --- |
| Project actions, worktree setup and scheduled task wake checks | `OPENWAGGLE_PROJECT_ROOT` and `OPENWAGGLE_WORKTREE_PATH`, as above |
| Built-in terminal | `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=OpenWaggle` and `TERM_PROGRAM_VERSION` set to the app version |

A built-in terminal starts from a fresh copy of the app's environment. OpenWaggle removes every `OPENWAGGLE_*` variable, the Electron and Node.js variables that can inject code (such as `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` and `NODE_PATH`), and, on Linux, the AppImage runtime paths. See [Built-in terminal](/docs/developer-workflow/built-in-terminal).

## Removed for source control commands

When OpenWaggle runs `gh`, `glab` or `src`, it removes these so the command uses the account stored in that CLI's own keyring, for the host of the project's Git remote:

| Kind | Variables |
| --- | --- |
| Tokens | `GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN`, `GITLAB_PRIVATE_TOKEN`, `OAUTH_TOKEN`, `CI_JOB_TOKEN`, `SRC_TOKEN` |
| Host and repository | `GH_REPO`, `GH_HOST`, `GITLAB_REPO`, `GITLAB_HOST`, `GITLAB_API_HOST`, `GITLAB_SSH_HOST`, `GITLAB_HEAD_REPO`, `GITLAB_URI`, `GITLAB_URL`, `GLAB_REPO`, `GLAB_HOST`, `SRC_HOST` |

`GH_CONFIG_DIR`, `GLAB_CONFIG_DIR`, `XDG_CONFIG_HOME` and, on Windows, `APPDATA` tell OpenWaggle where those CLIs keep their host lists.

Reading, creating and merging GitHub and TanStack Source pull requests does not go through `gh` or `src`, so OpenWaggle reads these from the environment it started with, after a token saved in Settings and before the CLI sign-in:

| Variable | Applies to |
| --- | --- |
| `GH_TOKEN`, `GITHUB_TOKEN` | github.com and GitHub Enterprise Cloud hosts (`*.ghe.com`) |
| `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN` | The host that `GH_HOST` names |
| `SRC_TOKEN` | The host that `SRC_HOST` names, or source.tanstack.com when `SRC_HOST` is not set |

[Choose the GitHub credential](/docs/developer-workflow/pull-requests#choose-the-github-credential) and [Choose the TanStack Source credential](/docs/developer-workflow/pull-requests#choose-the-tanstack-source-credential) cover the order.

## Internal

OpenWaggle sets these between its own processes. Do not set them yourself.

| Variable | Use |
| --- | --- |
| `OPENWAGGLE_CLI_OUTPUT_FD` | The file descriptor the `openwaggle` command writes its output to. The Linux command sets it to `3` |
| `OPENWAGGLE_SHELL_ENVIRONMENT_REFRESHED_SINCE` | Tells a Session Host that the desktop app is reading the login shell, so it does not read it again |
| `OPENWAGGLE_STARTUP_TIMINGS` | Set to `1` for a Session Host started by an app that measures its startup with `--openwaggle-startup-timings` |
| `OPENWAGGLE_AUTOMATION_*` | Used by OpenWaggle's own tests |

## Building from source

| Variable | What it does | Default |
| --- | --- | --- |
| `OPENWAGGLE_RELEASE_CHANNEL` | Builds a released channel: `stable`, `beta`, `rc` or `alpha`. Only the release workflow sets it | Not set, so the build is a Dev build |
| `OPENWAGGLE_DEV_SLUG` | Names a Dev build, as in `OpenWaggle Dev (<slug>)`, and its own app data folder | The Git branch, else `local` |
| `ELECTRON_RENDERER_URL` | The development server address `bun run dev` gives the app | Set by `bun run dev` |

See [Building from source](/docs/developer-guide/building-from-source).
