---
status: accepted
---

# A stale Session Host is found by its user lookup, and a restart may kill it

The Session Host is detached, so on macOS it can outlive the login it started in. When WindowServer crashed twice on
22 December 2026, macOS ended the login and the Host went on serving, cut off from its launchd session. Every process
it started then failed to look up its own user: `ssh` printed "No user exists for uid 501", `dscl` returned
`eServerError`, and git, `gh` and stored accounts stopped working (#707). The window reconnected to that Host, nothing
said what was wrong, and only a `kill` from a terminal got out of it.

The maintainer accepted the decisions below on 26 December 2026. They amend ADR 0039, which had no forced stop.

## What makes a Host stale

A Host is stale when a process it starts now cannot look up its user while a process the asking client starts can. Both
run `/usr/bin/id -un`, which prints the numeric user ID when the lookup fails and takes about 3 ms. The Host looks twice
before it says the lookup failed. When the client's own lookup fails too, or one cannot be read, the answer is
"unknown" and nothing is shown. Only macOS is checked, so a Linux service Host is never called stale.

The Host answers in a `status` operation of `local-host-v1`. A client asks; the Host never watches itself.

- **The lookup needs a new process.** In a process that had looked up its user once, `getpwuid` went on succeeding after
  its login session was gone, while a child it started failed. A check inside the Host would report a stale Host as
  healthy.
- **The audit session ID was rejected.** It differs between working Hosts: on a healthy Mac the desktop login had 100002
  and a background job of the same user 100039. Reading another process's ID needs a native module or
  `launchctl print`, whose manual says its output is not an API.
- **`launchctl managername` was rejected** as the signal. It fails in the simulation, but nobody recorded it in the
  incident, and the user lookup is what breaks git.

## Restarting

**Session Host restart** ends the running Host and leaves a fresh one: `openwaggle host restart`, and in the window the
stale Host's card, the macOS app menu and Settings. All of them share one implementation.

1. The client checks its own lookup. A shell that belongs to an ended login is refused, because a Host it started would
   be stale from its first second.
2. With no active Run it goes on at once. Otherwise the person chooses to restart now or cancel, and sees how many Runs
   stop. The CLI asks on the terminal; without one it needs `--yes`, or exits 6. There is no "when idle": those Runs
   already fail on git and GitHub. As with an update's Restart now (ADR 0040), only Runs are asked about; a running
   Action, such as a dev server, ends with the Host. When another Host answers after the yes, it is asked about anew.
3. It sends the `local-host-v1` stop with `purpose: 'restart'`. The Host interrupts its Runs at once, as
   `local-user:host-restart`, and drains the rest with the update stop's 10-second deadline (ADR 0047).
   A Host that refuses the stop is left alone, also when systemd runs it, and so is one that speaks no protocol
   revision the client knows: both answered, so neither hangs.
4. A Host whose process has not exited 20 seconds after the request is killed with SIGKILL.
5. A new Host starts from the client's own login. An open window may start it first; the restart then attaches to that
   one. A Host that a systemd user service runs is restarted by systemd, never by the client.

The kill needs proof that the process is this profile's Host, because process IDs are reused. A Host records its process
ID, its process start time and its instance ID beside its database once it serves clients, and removes them only as it releases the profile, so a Host
that hangs while it stops can still be ended. The client kills only when
the live process has the recorded start time and the profile's ownership lock is still held. Otherwise it refuses, and
says why. When nobody holds the lock there is nothing to kill: the profile is free and the new Host starts. A Host from a version without the record cannot be killed this way.

Only the local user may restart the Host, from the CLI or the desktop app. Access profiles and agents may not.

## What is left after a restart

Sessions, worktrees and Workers stay as they were, and nothing resumes on its own. A Run the restart stopped reads
"Stopped by the Session Host restart", as the app update has its own line. A Run that a kill cut off is a
**Session Host loss** and keeps its "Run interrupted" card. This narrows the issue's criterion, which named the card for
every interrupted Run.

## The CLI in a shell of an ended login

Electron aborts there before any JavaScript runs (exit 134), so `openwaggle host status` could not even say what was
wrong. The macOS shim now runs `openwaggle host …` and `openwaggle status` with the app's binary as Node, which works there, through the same
entry as the standalone build (ADR 0095); the desktop app ships that entry for it. Other commands stay on Electron and
still abort in such a shell. `status`, `host status`, `host start` and `host restart` tell the person to open a new terminal.
`host stop` still works. An agent gets that sentence and nothing about Sessions.

`openwaggle host status` and `openwaggle status` print their report for a stale Host and exit 8 (host unavailable).

## Without asking

The window never restarts a Host on its own. `openwaggle host start` does replace a stale Host that has no active Run or
Action, because Background start runs it at login with no window to ask in; otherwise Scheduled tasks would go on firing
in a Host that cannot reach git. With active work it leaves the Host alone and exits 8.

## Consequences

- The simulation that found all this runs a process with a dead launchd bootstrap port. It gives the incident's `ssh`
  and `dscl` errors and its exit 134.
- A real logout confirmed the check and the restart on macOS 26.7.3 (2026-12-27): an idle Host outlived its login,
  `id -un` in a process of that login printed the user ID instead of the name, and from the new login
  `openwaggle host status` said stale and `openwaggle host restart` replaced the Host. The exit 134 in a terminal of the
  ended login, fast user switching and SSH were not tried.
- A Host that stopped answering can be restarted too, on every platform, and its Runs end as a Session Host loss.
