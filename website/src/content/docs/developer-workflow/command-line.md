---
title: "Command line"
description: "Open the app, run an agent headlessly, check the Session Host, and find every openwaggle command."
order: 5
section: "Developer docs"
kind: "reference"
---

The `openwaggle` command opens the desktop app, and runs every other OpenWaggle command without a window. [Installation](/docs/getting-started/installation) puts it on your `PATH`, and [Control a Hive from outside the app](/docs/using-openwaggle/hives-and-sessions#control-a-hive-from-outside-the-app) shows how to work with sessions from a terminal. From a source checkout, run `bun run cli:dev -- <command>` instead.

## Open the app

| Form | Command | What it does |
| --- | --- | --- |
| No arguments | `openwaggle` | Opens the desktop app, or brings it to the front if it is already open |
| Current folder | `openwaggle .` | Opens the desktop app on the project in the current folder |
| Folder | `openwaggle <path>` | Opens the desktop app on the project at `<path>` |
| Session link | `openwaggle openwaggle://sessions/<session-id>` | Opens the desktop app on that session, like clicking its [session link](/docs/using-openwaggle/chat-and-tools#session-links) |
| Help | `openwaggle --help` | Lists every command |
| Version | `openwaggle --version` | Prints the installed version |
| Command help | `openwaggle help <command>` | Prints the usage of one command. `openwaggle --help <command>` and `openwaggle <command> --help` do the same |

`openwaggle <path>` accepts any existing folder. It selects that project and starts a new draft session in it, as choosing the project in the sidebar does. A file opens the folder that contains it. If the app is already open, the open app takes the project and comes to the front, so you never get a second copy. On macOS it opens a new window when none is open.

A command name wins over a folder with the same name, so write `./hive` to open a folder called `hive`. After a session link, any further argument is a mistake, and so is an `openwaggle:` value that is not a session link. Neither opens the app.

## Commands

| Command | What it does |
| --- | --- |
| `run` | Runs an agent in a project and streams its reply to the terminal |
| `status` | Shows whether the Session Host is running and which runs are active |
| `host` | Checks on, starts, or stops the background Session Host |
| `setup` | Sets up the Linux boot service, signs in to a provider, and checks that the Session Host answers. See [setup](#setup) |
| `providers` | Lists, signs in to, or signs out of AI providers without a desktop window. See [providers](#providers) |
| `uninstall` | Removes the standalone Linux Session Host (or desktop AppImage) and cleans up its service. See [uninstall](#uninstall) |
| `hive` | Finds, starts, messages, steers, waits for, and exports sessions, and reviews worker delegations. See [Hive CLI](/docs/developer-workflow/hive-cli) |
| `waggle` | Sends one message to several models at once, and compares, fuses or keeps the results. See [waggle](#waggle) |
| `schedules` | Creates and manages [scheduled tasks](/docs/using-openwaggle/scheduled-tasks) |
| `agents` | Validates, imports, explains, and edits [agent definitions](/docs/extending/agent-definitions) |
| `access` | Manages named access profiles for agents and scripts. See [Hive CLI](/docs/developer-workflow/hive-cli#access-profiles) |
| `mcp` | Adds, lists, and signs in to [MCP servers](/docs/configuration/mcp-reference#command-line), or serves OpenWaggle over MCP |
| `extensions` | Installs, lists, updates, and removes [OpenWaggle extensions](/docs/extending/openwaggle-extensions). See [extensions](#extensions) |
| `update` | Checks for and installs updates. See [update](#update) |
| `recovery` | Inspects or restores the copy of the database made before a migration |
| `browser` | Sets up a Linux machine for the Session Host's headless browser. See [browser setup](#browser-setup) |

None of these open a window. They talk to the Session Host, the background process that runs sessions and agent runs. The Session Host starts when a command needs it and keeps running while work is active. A session you start from the terminal shows up in the desktop app whenever you open it, with its live progress.

[Environment variables](/docs/reference/environment-variables#app-and-cli) lists the variables the app and the `openwaggle` command read, such as `OPENWAGGLE_USER_DATA_DIR` and `OPENWAGGLE_PROFILE`.

## Mistakes

A mistake never opens the app. `openwaggle` prints the error, a suggestion when one is close, and the full help to stderr, then exits with status 2. For `openwaggle hvie list` it prints:

```text
openwaggle: unknown command 'hvie'. Did you mean 'hive'?

OpenWaggle 1.0.0

Usage:
  openwaggle                    Open the desktop app, or focus it if already open
  ...
```

| Input | Example | Result |
| --- | --- | --- |
| Unknown command | `openwaggle hvie list` | Exit 2, with a suggestion |
| Unknown short option | `-x` | Exit 2 |
| Mistyped help or version | `--hlep`, `--HELP`, `--h`, `--verison`, `--v` | Exit 2 |
| Value after version | `--version hive` | Exit 2 |
| Extra or unknown help topic | `--help hive list`, `help hvie` | Exit 2 |
| Missing path | `openwaggle ./missing` | Exit 2 |
| Unknown long option, then a word | `openwaggle --json hive list` | Exit 2 in the installed app |
| Command as a switch | `--status` | Exit 2, naming the command it meant |
| Command renamed before 1.0 | `sessions list`, `delegations accept` | Does not run, and names the `hive` command it became |
| Other long switch on its own | `--remote-debugging-port=9222` | Passed to Electron, which starts the app |

A development build passes an unknown long option followed by a word to Electron, which needs such arguments. A renamed command names its replacement, such as `hive list` or `hive delegation-accept`. With `--json` or `--jsonl` it reports a JSON error envelope instead of the usage text. Automation, debugging and the updater rely on other long switches reaching Electron.

## run

`openwaggle run` starts a new session in the current folder, or in `--project`, and waits for its run to finish.

```sh
openwaggle run fix the failing unit tests
```

With a project and a model:

```sh
openwaggle run --project ../api --model anthropic/claude-sonnet-4-5 "summarize the open TODOs"
```

With the prompt on stdin, here a diff to review:

```sh
git diff | openwaggle run --stdin --title "Review this diff"
```

Give the prompt as words after `run` or with one of `--text`, `--stdin` or `--input-file`, not both. Words after `--` are part of the prompt, which helps when the prompt contains something that looks like an option.

### Options

| Option | What it does |
| --- | --- |
| `--project <path>` | Project folder. Without it, `run` uses the current folder |
| `--text <prompt>` | The prompt |
| `--stdin` | Reads the prompt from stdin |
| `--input-file <path>` | Reads the prompt from a file |
| `--attach <path>` | Attaches a file. Repeat it for more files |
| `--title <title>` | Session title |
| `--workspace current\|local\|existing\|new-worktree` | Where the session works. Goes with `--workspace-id <id>`, `--base-ref <ref>`, and `--start-from-origin` |
| `--agent <name>` | Uses an [agent definition](/docs/extending/agent-definitions) |
| `--model <provider/model>` | Model for the session |
| `--thinking <level>` | Thinking level the new session starts with |
| `--authorization ask-for-approval\|yolo` | Access mode for this run only. The session's saved mode does not change. `--yolo` is short for `--authorization yolo`. For a new session, `yolo` fails with `authorization_ceiling_exceeded` unless **Default access mode** is **YOLO (Full Access)** |
| `--interaction-timeout-ms <ms>` | Interrupts the run when a question stays unanswered for `<ms>` milliseconds. The command then exits with status 7. A usage-limit pause that [resumes by itself](/docs/providers/overview#resume-runs-when-a-usage-limit-resets) is not interrupted while its resume is scheduled |
| `--jsonl` | Prints the session's Session Host events as versioned records instead of text |
| `--idempotency-key <key>` | Reusing a key attaches to the run that key first started, instead of starting another |
| `--profile <name>` | Runs as a named access profile. Goes with `--credential-stdin` or `--profile-credential-file <path>` |

`--project` and `--jsonl` work only with `run`. The other options match `openwaggle hive launch`. See [Hive CLI](/docs/developer-workflow/hive-cli).

### Output

The agent's reply streams to stdout, so you can pipe it. Progress lines, tool calls, and questions go to stderr. With `--jsonl`, stdout gets the session's events instead, each as an `event` record like [`hive watch`](/docs/developer-workflow/hive-cli#wait-and-watch) prints, ending with a `run-settled` record that carries the exit status and, when there is one, the reason.

Text the agent controls, such as tool arguments and approval messages, can contain characters that change what a terminal shows. `run` prints control characters, text-direction overrides, and invisible characters (zero-width spaces, byte-order marks, variation selectors, tag characters, line separators) as escapes such as `\x1b` or `\u202e`. That way they cannot rewrite, reorder, or hide part of the line you are about to approve. Emoji, including joined sequences and subdivision flags, print normally. The reply on stdout gets the same treatment when stdout is a terminal. `run` leaves it untouched when you pipe it.

### Questions, approvals and stopping

| Situation | What `run` does |
| --- | --- |
| Approval, in a terminal | Asks `Allow? [y/N]`. Anything but `y` declines. |
| Question or approval, no terminal | Prints the command that answers it and keeps waiting |
| Ctrl-C | Interrupts the run and waits for it to stop |
| Ctrl-C again | Stops waiting, while the run may still be finishing in the Session Host |
| Reader of stdout goes away | Interrupts the run and exits, as with `openwaggle run ... \| head -1` |
| Run replaced or deleted | Says so and exits instead of waiting |
| Session Host drops the event stream | Follows the run again |
| Session Host exits | Exits with status 8 |

When the Session Host drops the event stream, `run` picks the run up where the stream stopped. If part of the reply was lost, `run` prints the run's final message once the run ends. A Session Host can also stop without closing the stream. A run that prints nothing then checks every 30 seconds that the Session Host still listens, and Ctrl-C exits at once when it does not.

You can answer an approval in the desktop app instead, and the terminal prompt goes away. Without a terminal, the command `run` prints is `openwaggle hive request-respond`, or `openwaggle hive approval-respond` for an approval. A Memory note approval is never asked in the terminal. `run` tells you to answer it in the desktop app, the only place that can.

After a Ctrl-C the session stays saved. Continue it with `openwaggle hive follow-up <session-id> --text "..."`, or open it in the app.

### Exit status

| Status | Meaning |
| --- | --- |
| `0` | The run completed |
| `1` | The run failed, or its result could not be read |
| `2` | Usage error |
| `3` | Authentication error |
| `4` | Authorization error |
| `5` | Not found |
| `6` | Conflict |
| `7` | A question was not answered before `--interaction-timeout-ms` ran out, so OpenWaggle stopped the run |
| `8` | The Session Host is unavailable, or exited during the run |
| `130` | The run was interrupted, or a second Ctrl-C stopped the command waiting while the run may still be finishing |

## waggle

`openwaggle waggle` starts a [Parallel Waggle](/docs/using-openwaggle/waggle-mode#run-a-parallel-waggle) from a terminal. It sends one message to several models, each in a session of its own, and waits for them to finish. The Session Host runs the attempts, so they keep going if you stop the command.

Name the models with `--models`. Add `x2` to run a model twice:

```sh
openwaggle waggle run --models anthropic/claude-sonnet-5-5,openai/gpt-5.4x2 "find the cause of the flaky login test"
```

Or use a saved lineup, by name or ID:

```sh
openwaggle waggle run --lineup Pair "find the cause of the flaky login test"
```

With neither option, `run` uses your default lineup. Inside a project that sets its own default lineup, the project's default wins. With no default, `run` fails with `Name models with --models or --lineup, or set a default lineup`. A group has 2 to 16 attempts in all. A lineup name that more than one lineup has is an error that lists the matches. Use the ID then.

### Ask other models about a session

`--from-session` asks other models about a message you already sent. The session joins the group as an attempt. Each model you name forks the session just before the message, works in a worktree of its own from the code as that turn left it, and gets the message again. A chat forks into chats, each in its own chat folder.

Replace `SESSION_ID` with the session's ID:

```sh
openwaggle waggle run --from-session SESSION_ID --models openai/gpt-5.4,google/gemini-3-pro
```

Without `--message`, `run` uses your latest message in that session. `--message NODE_ID` picks another one. The session must be a top-level session that is not in a Parallel Waggle already and has no run in progress. A message with attached files cannot be sent again yet.

### Commands

| Command | What it does |
| --- | --- |
| `run` | Starts a group. Waits for it unless you pass `--no-wait` |
| `wait GROUP_ID` | Waits until every attempt settles, or `--timeout-ms` runs out |
| `read GROUP_ID` | Prints each attempt's status, final reply, lines changed and session ID |
| `fuse GROUP_ID` | Starts a fusion of the finished attempts. `--sessions` picks some, `--model` and `--thinking` pick the fusion model |
| `keep GROUP_ID SESSION` | Keeps one session and archives the others. `--remove-other-worktrees` also removes their worktrees |
| `list` | Lists the groups you have not archived |
| `archive GROUP_ID` | Archives the whole group |
| `rename GROUP_ID TITLE` | Renames the group |
| `retry SESSION` | Sends an attempt's message again when it failed before the message went out |

`detach` and **Add model** stay in the app.

### Options

| Option | What it does |
| --- | --- |
| `--models <list>` | Models as `provider/model`, comma-separated, each with an optional `xN` (1 to 4) |
| `--lineup <name\|id>` | A saved lineup |
| `--thinking <level>` | Thinking level for the `--models` |
| `--project <path>` | The project the attempts work in. Without it, `run` uses the current folder |
| `--workspace separate-worktrees\|shared-folder` | Where the attempts work. Default `separate-worktrees` |
| `--prompt <text>` | The message, instead of the words after `run` |
| `--title <title>` | The group's name |
| `--auto-fuse --fusion-model <provider/model>` | Starts a fusion by itself once every attempt is done. `--fusion-thinking <level>` sets its thinking level |
| `--from-session <session>`, `--message <node id>` | Ask other models about a message of a session |
| `--no-wait` | Returns once the group has started, without waiting for the attempts |
| `--timeout-ms <ms>` | How long `run` and `wait` wait. Default 600000 for `run`. `run --no-wait` does not wait, so it ignores it |
| `--idempotency-key <key>` | A repeated `run` or `fuse` with the same key returns the first answer. After a `run --from-session` that fails because no attempt could be sent the message, use a new key to try again: the same key reuses the attempts it forked, which are archived |
| `--json` | Prints the response as a [JSON envelope](/docs/developer-workflow/hive-cli#json-output) |
| `--profile <name>` | Runs as a named access profile |

### Output and exit status

`run` waits by default and prints what `read` prints: the group, then each attempt's model, status, final reply, lines added and removed and session ID. With `--no-wait` it prints the group as it started (its ID, and each attempt's model and status, without replies), and `wait` or `read` returns the full report later. `--json` prints one `response` envelope for `waggle run`, or `waggle read` and so on.

`run` exits with 0 once every attempt has settled, and with 7 when `--timeout-ms` ran out first. The attempts keep running, so `waggle wait GROUP_ID` picks them up. An attempt settles when it finishes, fails, or stops to wait for you: one waiting for an approval or an answer counts as settled, so `run` can return while an attempt waits on you. Check each attempt's status. A refusal exits with the code for its [error kind](/docs/developer-workflow/hive-cli#error-kinds-and-exit-codes).

Starting a group needs the same access as launching a session: `sessions:create` and `sessions:start`. `read`, `wait`, `fuse`, `keep`, `archive`, `rename` and `retry` need what the same act on a session needs. An agent running in OpenWaggle uses the `hive` tool's [`waggle_*` actions](/docs/reference/hive#parallel-waggle) instead.

## status

```sh
openwaggle status
```

`status` never starts the Session Host. It says whether the Session Host is running and lists each active run with its session, run ID, model, how long it has run, and whether it is waiting for an answer. Add `--json` for machine-readable output.

```text
OpenWaggle 1.0.0
Session Host: running
Active runs: 1
  6f1c2a9e-4b7d-4f0e-9c1a-2d3e4f5a6b7c  Fix tests  (anthropic/claude-sonnet-4-5, 3m, waiting for an answer)
    Run 0b9d8c7e-1a2b-4c3d-8e9f-0a1b2c3d4e5f  in /Users/you/code/app
```

- When scheduled tasks are enabled, `status` also lists each one and when it fires next. An enabled task keeps the Session Host running, so look here when the Session Host stays up with no window open.
- If the running Session Host is an older version, `status` says that it hands over to this version once its active runs end. Any command, `status` included, asks an older Session Host to hand over.
- A detail `status` could not read, such as a session title, shows as unavailable. `status` never guesses it.
- On macOS, `status` also checks that the Session Host is not stale. A stale Session Host still runs from a macOS login that has ended, for example after you logged out and back in. It can no longer look up your user, so git, GitHub and stored accounts fail in its runs. `status` then shows `Session Host: running, but stale`, tells you to run `openwaggle host restart`, and exits with status 8. With `--json`, the report's `host.stale` is `true`. When the Session Host's answer cannot be read, `status` names nothing.
- `openwaggle host status` is the same command. Checking the status counts as activity, so an idle Session Host waits another 5 minutes, by default, before it exits.
- An agent running inside OpenWaggle must pass an access profile with `--profile`, as with `openwaggle hive`. It should normally use its `hive` tool instead.

## host start

```sh
openwaggle host start
```

`host start` starts the Session Host with no window if it is not running, then returns. With no scheduled task enabled, the Session Host exits again 5 minutes later by default. To start it at login, so scheduled tasks keep firing after a restart, see [Scheduled tasks](/docs/using-openwaggle/scheduled-tasks#keep-tasks-running-after-a-restart).

If the running Session Host is stale, `host start` replaces it when it has no active run or running action. With active work, it leaves the Session Host running, says so, and exits with status 8. Run `openwaggle host restart` when you can stop that work.

## host stop

The Session Host exits on its own 5 minutes after its last work ends, by default, unless a scheduled task is enabled. Every update also stops it before installing. So you rarely need `host stop`.

```sh
openwaggle host stop
```

`host stop` makes the Session Host refuse new work at once. It exits as soon as its active runs, running actions, exports, and other work it owns finish. It never interrupts a run, and the command says what the Session Host is waiting for. Follow-ups already queued behind an active run still run first. To stop sooner, pause the queue with `openwaggle hive queue-pause <session-id> --queue-revision <n>`. `openwaggle hive queue-list <session-id>` shows the revision.

While it stops, the Session Host still answers the commands that end work. You can read sessions (but not wait on them), answer a run's questions and approvals, interrupt a run with `openwaggle hive interrupt <session-id> --expected-run <run-id>` (`openwaggle status` lists both IDs), and stop an action in the desktop app, which keeps showing your sessions. Commands that start work fail with a message that the Session Host is stopping.

In the desktop app, open terminals, file reads and saves, diffs and Git status keep working while the Session Host stops. New commits, staging, checkout, **Revert all**, push, new or restarted terminals, new provider sign-ins and new attachments are refused until it has stopped. When it exits, it closes the open terminals, even while the app is open, and keeps their output.

A run that is still finishing keeps the browser preview and the other desktop tools the app gives it, as long as the app stays open. The agent can still open, browse and read its browser preview tabs until the run ends. Then the Session Host exits as usual. During an update from an older version, the new app cannot talk to the older Session Host, so a run finishing there has no desktop tools either way.

If the desktop app is open, it starts a new Session Host the next time it needs one. Only you can stop the Session Host. Named access profiles and agents cannot.

To wait until the Session Host has exited, add `--wait`. `--timeout-ms` sets how long to wait:

```sh
openwaggle host stop --wait --timeout-ms 60000
```

### Stop for an update

```sh
openwaggle host stop --update
```

This is the stop an update uses. **Restart to update**, `openwaggle update`, and the install script all stop the Session Host this way before they replace the app.

1. If agent runs are active, it asks whether to wait until they finish (the default), stop them now, or cancel.
2. Stopping them now gives the Session Host 10 seconds to finish its work. Then it interrupts any run still active, marks it interrupted, and exits. So stopping now ends the runs within about 13 seconds.
3. The command returns once the Session Host process is gone.

It asks on the terminal, so it also works under `curl … | bash`. Without a terminal, as on Windows, it waits for the runs. An older Session Host that is handing over to this version cannot be told to stop its runs, so the command only waits for them.

Ctrl-C at the question cancels, like answering `c`. While it waits, Ctrl-C cancels the update too, though a stop already sent to the Session Host still goes ahead. While the desktop app is open, the command leaves the Session Host alone, because the app owns it then.

Scripts and package managers that cannot answer a question add `--if-idle`:

```sh
openwaggle host stop --update --if-idle
```

With `--if-idle`, the command never asks. It never stops a Session Host that has active agent runs. It says how many runs are still working and exits with status 6. It does not wait for an older Session Host that is handing over either. With no active runs, it stops the Session Host as it would without `--if-idle`.

### Options and exit status

| Option | What it does | Default |
| --- | --- | --- |
| `--wait` | Returns only once the Session Host has exited | Off |
| `--timeout-ms <ms>` | How long `--wait` waits | `120000` (2 minutes) |
| `--update` | Stops the Session Host for an update, as described above | Off |
| `--if-idle` | With `--update`, leaves a Session Host with active agent runs running, instead of asking | Off |
| `--json` | Prints the report as JSON | Off |

| Status | `host stop` | `host stop --update` |
| --- | --- | --- |
| `0` | The Session Host accepted the stop, or with `--wait`, exited | The Session Host exited |
| `1` | | The Session Host refused the stop |
| `2` | A misused option, such as `--if-idle` without `--update` | A misused option, such as `--wait` |
| `6` | | You cancelled, agent runs were active with `--if-idle`, the desktop app is open, or another OpenWaggle process, such as `openwaggle mcp serve`, keeps starting a new Session Host |
| `7` | With `--wait`, its work outlasted `--timeout-ms` | The Session Host had not exited after 20 seconds |
| `130` | | Ctrl-C while it waits |

## host restart

```sh
openwaggle host restart
```

`host restart` ends the running Session Host and starts a new one from your current login. Use it when `openwaggle status` says the Session Host is stale, or when it does not answer. The desktop app has the same restart: see [Restart the Session Host](/docs/configuration/session-recovery#restart-the-session-host).

1. If agent runs are active, it asks whether to stop them. Only `y` restarts. Any other answer, Ctrl-C or the end of input cancels. When the Session Host does not answer, its runs cannot be counted, so it asks too.
2. The Session Host stops its active runs at once. Their transcripts say **Stopped by the Session Host restart**. Then it gets 10 seconds to finish its other work, and exits. Running actions, such as a dev server, end with it, and `host restart` does not ask about them.
3. If the process is still there 20 seconds after it was asked to stop, `host restart` ends it with `SIGKILL`. It does that only when the Session Host's process record names that process, the process started at the recorded time, and the process still holds the Session Host's lock. Otherwise it says why it did not end the process.
4. It starts a new Session Host, or uses the one another OpenWaggle process started first, and checks that it is a new one.

On Linux, when a systemd user service runs the Session Host, `host restart` asks systemd to restart the service instead of ending the process. With no Session Host running, `host restart` starts one. It leaves a Session Host running when that one refuses the stop, or comes from a version of OpenWaggle this command cannot talk to, and says so.

Without a terminal, `host restart` cannot ask, so it refuses to stop active runs unless you add `--yes`:

```sh
openwaggle host restart --yes
```

Only you can restart the Session Host. Named access profiles and agents cannot.

| Option | What it does | Default |
| --- | --- | --- |
| `--yes` | Restarts without asking, even when agent runs are active | Off |
| `--json` | Prints the result as JSON | Off |

| Status | Meaning |
| --- | --- |
| `0` | A new Session Host runs |
| `2` | A misused option |
| `4` | `OPENWAGGLE_PROFILE` names an access profile |
| `6` | You cancelled, agent runs were active without a terminal or `--yes`, the old Session Host was not ended, or the Session Host that answers afterwards is the old one |
| `7` | The old Session Host was ended but its process is still there |
| `8` | The terminal belongs to a login that has ended, the new Session Host did not start, or the running one comes from a version of OpenWaggle this command cannot talk to |

A Session Host that refuses the stop keeps running, and `host restart` exits with the status of its reason, such as `3` for a refused credential.

### In a terminal of an ended login

A terminal you opened before you logged out and back in on macOS still belongs to the old login. A program started there cannot look up your user either, and a Session Host it started would be stale from its first second. In that terminal, `status`, `host status`, `host start` and `host restart` say so, ask you to open a new terminal, and exit with status 8. `host stop` still works there.

The `openwaggle` command runs `openwaggle status` and the `openwaggle host` commands without starting Electron, which cannot start in such a terminal. Every other command fails there, so open a new terminal.

## browser setup

```sh
openwaggle browser setup
```

With no desktop app open, or for a session the app has not opened, the Session Host runs the agent's browser tools in a headless browser it downloads on first use. See [When the desktop app is not open](/docs/developer-workflow/browser-preview#when-the-desktop-app-is-not-open). On Linux, `browser setup` prepares the machine for it once:

- On Ubuntu 23.10 and later, it writes and loads the AppArmor profile `/etc/apparmor.d/openwaggle-chrome-headless-shell-<uid>-<hash>`, where `<uid>` is your user ID and `<hash>` comes from your Session Host's browser folder. The profile lets Chrome's sandbox start for the browser in that folder and for no other path. Each user, and each app data folder of one user, gets its own profile, and a profile already there is loaded as it is.
- It installs the libraries the browser loads, and `fontconfig` and `fonts-liberation` when the machine has no font, with `apt-get`. Where a library has a newer `t64` name, it installs the name your release offers.
- Without `apt-get`, it names the libraries the downloaded browser is missing, for you to install with your package manager.

AppArmor matches the profile by path, not by program. Any program you place at that path in your browser folder runs unconfined and may create user namespaces, so run `browser setup` only on a machine where you accept that. Otherwise, set `OPENWAGGLE_HOST_BROWSER_SANDBOX=0` in the Session Host's environment, which turns Chrome's sandbox off instead. See [Environment variables](/docs/reference/environment-variables#session-host-browser).

Run it as the user the Session Host runs as, since the profile names that user's browser folder. Each step that needs root runs through `sudo`, which asks for your password. On macOS and Windows it has nothing to do. It reports a machine that is already set up and changes nothing.

`openwaggle browser setup` runs the OpenWaggle program, which is built on Electron. On a Linux server with no display, Electron may not start, and the command then fails before it changes anything. If that happens, run it in a desktop session on that machine.

| Option | What it does |
| --- | --- |
| `--dry-run` | Says what setup would do and changes nothing |

| Status | Meaning |
| --- | --- |
| `0` | The machine is set up, or there was nothing to do |
| `1` | A step failed, such as `apt-get` or `sudo` |
| `2` | An unknown option or command |

## extensions

`openwaggle extensions` installs an OpenWaggle extension from npm, a Git repository, a `.zip` file or a folder, and lists, updates and removes what you installed. There is no confirmation prompt. Installing an extension turns it on.

An extension runs code on your computer with your permissions. Install one only from a source you trust. You do so at your own risk.

Install a published npm package at an exact version:

```sh
openwaggle extensions install npm:@acme/notes-panel@1.2.0
```

Install from a Git tag:

```sh
openwaggle extensions install git:github.com/acme/notes-panel@v1.2.0
```

Install into the project you are working in instead of for every project:

```sh
openwaggle extensions install ./notes-panel.zip --project
```

| Command | What it does |
| --- | --- |
| `install <source>` | Installs the extension, or replaces the copy you installed before |
| `list` | Lists the installed extensions with their ID, version, scope, on or off, source, and repository |
| `update [<id>]` | Updates one extension, or with no ID every extension installed from a source |
| `remove <id>` | Removes the extension |

### Sources

| Source | Example | Update moves to |
| --- | --- | --- |
| npm package | `npm:@acme/notes-panel` | The latest version |
| npm package at a version | `npm:@acme/notes-panel@1.2.0` | Nothing. An exact version stays pinned |
| Git repository | `git:github.com/acme/notes-panel` | The latest commit |
| Git repository at a tag | `git:github.com/acme/notes-panel@v1.2.0` | Nothing. A tag, branch or commit after `@` stays pinned |
| Git URL | `https://github.com/acme/notes-panel#v1.2.0` | As with `git:`. Put the tag, branch or commit after `#` |
| Zip file | `./notes-panel.zip` | The zip's new contents. `update` reads the zip again at the path you installed it from, and uses its contents if the file changed |
| Folder | `./notes-panel` | Nothing. The extension runs from the folder |

OpenWaggle fetches npm and Git sources with Pi's package installer, then copies the extension into the extension folder, named by its ID. An npm package brings its dependencies into its own `node_modules` folder. An `ssh://` or `git://` Git URL works too. A relative path is read from the current folder. If the extension declares a local build, OpenWaggle runs it right after the install, with no question. If a fetch takes longer than 10 minutes, OpenWaggle stops waiting for it and reports that nothing was installed. The extension you installed before stays as it was. The download may still finish in the background, into a folder OpenWaggle has already removed.

The extension is the folder that holds `openwaggle.extension.json`. In a zip file it can be at the top or inside a single top-level folder. OpenWaggle refuses a source without that file, or with a manifest that is not valid, and names the problem.

A folder install is for developing an extension. OpenWaggle does not copy it, so it runs your edited files the next time it lists extensions, for example when you click **Refresh** on the **Extensions** page. Removing a folder install only forgets the folder. The folder and its files stay.

`install` refuses to replace an extension that you put into the extension folder by hand. Remove it first. Installing again also clears what you set for that extension before, such as turning it off. A project install also clears **Disable for project** in that project. `update` keeps those settings.

### Where extensions go

| Scope | Option | Folder |
| --- | --- | --- |
| Every project | None | `extensions` in the [app data folder](/docs/reference/data-locations#app-data-folder) |
| One project | `--project` or `-l` | `.openwaggle/extensions/` at the root of the open project that holds the current folder |

With `--project`, you can run the command from any folder inside a project you opened in OpenWaggle. OpenWaggle refuses a folder that is in no open project, and names it.

Each extension folder also holds `.installs.json`, which records where each extension came from. `update` reads it to fetch the same source again, and `list` reads it to show the source and the folder of a folder install. An extension without an entry there was put in by hand, and `update` leaves it alone.

`.installs.json` belongs to your computer: it holds paths on it, such as where a zip file or folder was. Do not commit it, even in a project's `.openwaggle/extensions/` folder.

A Git URL can carry a user name and token, such as `https://user:token@github.com/acme/notes-panel`. OpenWaggle uses them for that install only. `.installs.json`, `list` and `--json` show the URL without them, so `update` fetches without them. To update a private repository, let Git find your credentials itself, for example with a credential helper. An `ssh://` URL keeps its user name.

The record also keeps the web address of the repository the extension lives in, and `list` shows it. A Git install uses the address it was cloned from. An npm package, zip file or folder uses the `repository` field of its `package.json`. OpenWaggle turns the usual forms into a web address, such as `git+https://github.com/acme/notes-panel.git`, `git@github.com:acme/notes-panel.git`, `github:acme/notes-panel` and `acme/notes-panel`. Without one, `list` shows `-`, and `--json` gives `null`.

### Options and exit status

| Option | What it does |
| --- | --- |
| `--project`, `-l` | Acts on the open project that holds the current folder instead of every project |
| `--json` | Prints the result as JSON |

| Status | Meaning |
| --- | --- |
| `0` | Done |
| `1` | The install failed, or `update` could not update at least one extension. The others still update |
| `2` | Usage error |
| `5` | No extension with that ID is installed in that scope |
| `6` | `update <id>` named an extension that was put in by hand |
| `8` | The Session Host is unavailable |

## setup

`openwaggle setup` configures the Linux systemd user service (`openwaggle-host.service`), checks user lingering, checks or prompts for AI provider sign-in, and verifies that the Session Host answers. See [Install on a Linux server](/docs/getting-started/linux-server).

When the service is running and setup changes its unit, setup stops the Session Host the way `openwaggle host stop --update` does before it restarts the service, with `--if-idle` when you pass `--yes` or `--json`. A Session Host that does not stop keeps running, and setup prints the `systemctl --user restart openwaggle-host.service` command to run later.

```sh
openwaggle setup
```

| Option | What it does |
| --- | --- |
| `-y`, `--yes` | Accepts defaults without interactive prompts |
| `--no-service` | Skips installing and starting `openwaggle-host.service` |
| `--skip-providers` | Skips the provider sign-in step |
| `--json` | Prints the setup summary as JSON (implies `--yes`) |

| Status | Meaning |
| --- | --- |
| `0` | Setup finished and the Session Host answers |
| `1` | `openwaggle-host.service` could not be installed or started, or no installed OpenWaggle was found for it, even if a Session Host started on demand answers |
| `2` | An unknown option |
| `8` | The Session Host does not answer |

`install.sh --server` runs `openwaggle setup` last and exits with its status.

## providers

`openwaggle providers` manages AI provider credentials in Pi's `~/.pi/agent/auth.json` without a desktop window.

```sh
openwaggle providers list
```

```sh
openwaggle providers login
```

| Command | What it does |
| --- | --- |
| `list [--json]` | Lists available providers, their auth state, and supported methods |
| `login [<provider>] [--api-key \| --api-key-stdin] [--method oauth\|api-key]` | Signs in with browser OAuth (printing the URL and code for remote use) or saves an API key |
| `logout <provider>` | Removes stored credentials for `<provider>` |

## uninstall

`openwaggle uninstall` removes the standalone Linux Session Host (or the Linux desktop AppImage with `--desktop`) and cleans up `openwaggle-host.service`. It leaves systemd lingering as it was and keeps `~/.openwaggle/` and `~/.pi/`.

```sh
openwaggle uninstall
```

| Option | What it does |
| --- | --- |
| `-y`, `--yes` | Proceeds without interactive confirmation. It stops the Session Host only when it is idle, as `openwaggle host stop --update --if-idle` does, so while agent runs are active uninstall removes nothing and exits `6` |
| `--desktop` | Removes the Linux desktop AppImage and its `openwaggle.desktop` entry, from `~/.local/share/applications/` and from `$XDG_DATA_HOME/applications/`, and handles the boot service handoff |
| `--purge-data` | Also permanently deletes your sessions, settings, and the rest of OpenWaggle's app data and cache folders, but keeps `~/.openwaggle/` and `~/.pi/`. It asks a separate confirmation first. With `--yes` or `--json` it deletes them without asking. While the other install, the desktop app or the standalone Session Host, remains, it keeps the app data they share and says so, with `dataKeptFor` in `--json` |
| `--json` | Prints the uninstall summary as JSON (implies `--yes`) |

Without `--yes`, uninstall asks before it removes anything and stops the Session Host as `openwaggle host stop --update` does, asking what to do about active agent runs.

| Status | Meaning |
| --- | --- |
| `0` | Uninstalled, or nothing was installed |
| `1` | Uninstall failed, or `--purge-data` refused the folder it would delete |
| `2` | An unknown option |
| `6` | You cancelled, or the Session Host did not stop: agent runs were active with `--yes`, the desktop app is open, or the Session Host did not stop in time |

`--purge-data` refuses to delete an app data or cache folder that holds more than OpenWaggle's data, such as your home folder, a folder above it, or `~/.openwaggle/`, `~/.pi/` or a folder inside them, which `OPENWAGGLE_USER_DATA_DIR` or `XDG_CACHE_HOME` could name directly or through a symbolic link. It then exits `1` before it removes anything.

## update

`openwaggle update` checks for and installs a newer release of the build you run. On the desktop app it updates the app. [Change the update channel](/docs/getting-started/installation#change-the-update-channel) describes that. On the standalone Linux Session Host it updates the tarball in `~/.local/lib/openwaggle/host`, as [Update the standalone Session Host](/docs/getting-started/linux-server#update-the-standalone-session-host) describes. Neither runs on its own.

```sh
openwaggle update --check
```

| Option | What it does |
| --- | --- |
| `--channel <channel>` | Saves `stable`, `beta` or `alpha` as the channel, then updates from it. The channel stays saved if the update fails. With `--check`, it only looks |
| `--version <version>` | Installs this exact release without changing the saved channel. It refuses an older version |
| `--check` | Reports the newest release without installing it |
| `-y`, `--yes` | On the standalone Session Host, stops the Session Host only when no agent runs are active, instead of asking |
| `--json` | Prints one result in the [CLI response envelope](/docs/developer-workflow/hive-cli#json-output) with `"command":"update"`. On the standalone Session Host it implies `--yes` |

`--channel` and `--version` cannot be used together.

The standalone Session Host's update checks every release before it installs it. Today that check compares the tarball's SHA-256 with its line in the release's `SHA256SUMS.txt`, as `install.sh --server` does. A missing `SHA256SUMS.txt`, a missing line, or a different checksum stops the update, and nothing is installed. It downloads over HTTPS only and refuses a redirect to plain HTTP.

| Status | On the standalone Session Host |
| --- | --- |
| `0` | Updated, already up to date, or `--check` finished |
| `1` | The release server could not be reached, the release or its tarball was refused, the checksum failed, the update lock could not be taken (for example, `flock` from util-linux is missing), the update marker could not be written, or the new version did not start and the update moved back to the previous one |
| `2` | A misused option, `--version` is older than the installed version, or the installed version is not a release version it can compare |
| `3` | The access profile's credential could not be read while reading the saved channel |
| `4` | An OpenWaggle agent ran the command. Agents cannot check for or install updates |
| `5` | No standalone Session Host is installed, or the release does not exist or has no tarball for this machine |
| `6` | You cancelled, agent runs were active with `--yes` or `--json`, the desktop app is open or runs this account's Session Host, another OpenWaggle process keeps starting a new Session Host, another install or update is running, or `--check` found an interrupted update |
| `7` | Reading a release took over 30 seconds, its download took over 15 minutes, or the Session Host had not stopped after 20 seconds |
| `8` | The Session Host did not answer when the command read or saved the update channel |

The command reads the saved channel from the Session Host, except with `--version`, or with `--check --channel`, when you do not also pass `--json`. Statuses 3 and 8 come from that step.
