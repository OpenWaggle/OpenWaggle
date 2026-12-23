---
title: "Install on a Linux server"
description: "Install the standalone Linux Session Host, start it at boot with systemd, and sign in to AI providers without a browser."
order: 3
section: "Getting started"
kind: "guide"
---

The standalone Linux Session Host runs OpenWaggle on a server or remote Linux machine with no display and no Electron. It bundles Node.js, the Session Host, and the `openwaggle` command in one verified tarball.

Linux x64 is supported on distributions with glibc 2.35 or later, such as Ubuntu 22.04, Debian 12, or Fedora 36. Linux ARM64 is available as a preview build.

## Install the standalone Session Host

Run the install script as the regular user account that will run OpenWaggle:

```bash
curl -fsSL {{install-url}} | bash -s -- --server
```

To read the script before you run it, open [{{install-script-raw-url}}]({{install-script-raw-url}}).

If you run the script interactively as root, it offers to create a dedicated regular user account with `useradd` and re-run the installer with `sudo -u` so the Session Host and your agent shells do not run as root. Non-interactive root runs refuse unless you pass `--allow-root`.

Here is what the script does:

1. Downloads the Linux Host tarball (`openwaggle-host-VERSION-linux-x64.tar.gz` or `arm64`) and `SHA256SUMS.txt` over HTTPS.
2. Verifies the tarball's SHA-256 checksum before extracting anything. If `SHA256SUMS.txt` is missing, has no entry for the tarball, or does not match, the script deletes the download and stops without installing.
3. Extracts the release into `~/.local/lib/openwaggle/host/VERSION`, points `~/.local/lib/openwaggle/host/current` at it, and puts the `openwaggle` command in `~/.local/bin/openwaggle`.
4. Runs `openwaggle setup` to configure the boot service, sign in to an AI provider, and check that the Session Host answers.

To install without interactive prompts, pass `--yes`. Add `--no-service` to skip systemd setup, or `--skip-providers` to skip provider sign-in:

```bash
curl -fsSL {{install-url}} | bash -s -- --server --yes --no-service
```

These options, and `--allow-root`, apply only with `--server`. Without it the script installs the desktop app, ignores them and prints a warning for each.

### Verify a release attestation by hand

Every release also publishes a GitHub artifact attestation for each Host tarball. The checksum protects against a damaged download, not a changed release. Until OpenWaggle checks attestations automatically, you can check a downloaded tarball yourself with GitHub CLI 2.49 or later. Replace `TARBALL_FILE` with the downloaded `.tar.gz` file:

```bash
gh attestation verify TARBALL_FILE --repo OpenWaggle/OpenWaggle
```

## Run openwaggle setup

You can run setup again at any time to configure the boot service, enable lingering, sign in to another provider, or verify that the Session Host answers:

```bash
openwaggle setup
```

### Start at boot with systemd

On a Linux machine with systemd, `openwaggle setup` writes `~/.config/systemd/user/openwaggle-host.service`, enables it, and starts it. The unit runs `openwaggle host run`, which keeps the Session Host running while idle until you stop it with `openwaggle host stop` or `systemctl --user stop openwaggle-host.service`.

If you run setup again and the service's settings change, for example because your `PATH` changed, setup stops the running Session Host the way an update does before it restarts the service. When agent runs are still working, it asks whether to wait for them, stop them, or cancel. With `--yes` it stops the Session Host only when no agent runs are active. A Session Host that did not stop keeps running with its old settings, and setup prints the command to restart it later:

```bash
systemctl --user restart openwaggle-host.service
```

So the service starts at boot before you log in, systemd needs user lingering turned on for your account. `openwaggle setup` checks lingering, reports when it is off, and asks to run the one step that needs `sudo`. Replace `YOUR_USER` with your Linux username if you run it yourself later:

```bash
sudo loginctl enable-linger YOUR_USER
```

Starting, stopping, restarting, and updating never need root afterwards.

If the machine does not run systemd, `openwaggle setup` tells you and prints the command to run the Session Host in the foreground yourself:

```bash
openwaggle host run
```

### Turn off usage statistics for the service

Released builds send anonymous usage statistics and error reports. On a server with no desktop app, set `DO_NOT_TRACK=1` in the service's environment. Run this command and add `[Service]` with `Environment="DO_NOT_TRACK=1"`:

```bash
systemctl --user edit openwaggle-host.service
```

Then restart the service:

```bash
systemctl --user restart openwaggle-host.service
```

## Sign in to an AI provider without a browser

OpenWaggle reads and saves provider credentials in Pi's `~/.pi/agent/auth.json`. To sign in from a terminal over SSH, run:

```bash
openwaggle providers login
```

For browser OAuth providers, OpenWaggle prints the sign-in link and any device code so you can open the link on another computer and paste the code back. To check which providers are configured, run:

```bash
openwaggle providers list
```

To save an API key from a script without a terminal, pipe the key to `--api-key-stdin`. Replace `PROVIDER` with a provider ID from `openwaggle providers list`, such as `anthropic` or `openai`:

```bash
printf '%s\n' "$API_KEY" | openwaggle providers login PROVIDER --api-key-stdin
```

## Update the standalone Session Host

The standalone Session Host never updates itself. To install the newest release on your update channel, run:

```bash
openwaggle update
```

The channel starts as the one your build came from, such as `beta` for a Beta release. `openwaggle update` takes the same `--check`, `--channel`, `--version` and `--json` options as on the desktop app, described in [Change the update channel](/docs/getting-started/installation#change-the-update-channel). As on the desktop app, `--channel` saves the new channel before it looks for a release, so the channel stays saved even when the update then fails. Here is what it does:

1. Downloads the new tarball over HTTPS into a private temporary folder. It reads the release's `SHA256SUMS.txt` over HTTPS too, without saving it, and checks the tarball's SHA-256 checksum. If the checksum is missing or does not match, it stops and installs nothing.
2. Checks that every file in the tarball stays inside its release folder, then extracts the release into `~/.local/lib/openwaggle/host/VERSION`, beside the version you run now.
3. Stops the Session Host the way `openwaggle host stop --update` does. When agent runs are still working, it asks whether to wait for them, stop them, or cancel. With `--yes` or `--json` it stops the Session Host only when no agent runs are active. If the Session Host keeps running, the update removes the new folder, leaves your version in place, and exits with status 6.
4. Points `~/.local/lib/openwaggle/host/current` at the new version and restarts `openwaggle-host.service`. Without the service, it starts the new Session Host itself.
5. Waits up to 60 seconds for `openwaggle status` to report the new version running.

If the new Session Host does not answer in time, the update moves `current` back to the version you had, starts its Session Host again, deletes the new version, and exits with status 1.

From step 4 until the new Session Host answers or the update has moved back, Ctrl-C, a closed SSH session and `SIGTERM` do not stop the command. It says it is finishing first. If the update is killed anyway, for example by `SIGKILL` or a power loss, the next `openwaggle update` moves back to the version you had and exits with status 1, and `openwaggle update --check` exits with status 6 until then. If you installed another version with the install script since, the update keeps it.

One install or update changes `~/.local/lib/openwaggle/host` at a time. Both hold a lock on the file `~/.local/lib/openwaggle/host/.update.lock` with `flock` from util-linux, which Ubuntu and Debian install by default. While one runs, `openwaggle update` exits with status 6 and the install script stops. The system lets go of the lock when the process that holds it ends, even if it is killed, so a lock is never left behind. The file stays. Don't delete it: a run started after that would lock a new file while the one holding the old file is still changing the Session Host. `openwaggle update --check` holds the lock only for the instant it checks it, and exits with status 6 when an install or update is running. An install, update or `--check` that starts in that same instant may be told an update is running: run it again.

The update keeps the version it replaced, so that a failed update can move back to it, and deletes older versions. No command switches back to the kept version by hand. To check for a release without installing it, run:

```bash
openwaggle update --check
```

If the desktop app runs this account's Session Host, `openwaggle update` changes nothing and exits with status 6. Update the desktop app instead, from **Settings > General > About & Updates** or with `{{install-command}}`. See [update](/docs/developer-workflow/command-line#update) for every option and exit status.

## One Session Host per account

The standalone Host and the Linux desktop app share one app data folder and run one Session Host per Linux account:

- If the desktop app (`~/.local/lib/openwaggle/OpenWaggle.AppImage`) is already installed, `install.sh --server` installs no tarball and points `openwaggle-host.service` at the desktop app's Session Host. A desktop app too old to have `openwaggle setup` stops the script, which asks you to update the desktop app with `curl -fsSL {{install-url}} | bash` first.
- If you install the Linux desktop app later on a machine that already has the standalone Host, the desktop installer points `openwaggle-host.service` at the desktop app's Session Host and leaves the standalone tarball unused.
- If you remove the desktop app with `openwaggle uninstall --desktop` while `openwaggle-host.service` is installed, OpenWaggle switches the service back to an existing standalone tarball, offers to install the standalone tarball, or turns the service off and tells you.

## Uninstall

To stop the Session Host, disable and remove `openwaggle-host.service`, and delete `~/.local/lib/openwaggle/host`, run:

```bash
openwaggle uninstall
```

Uninstalling keeps your sessions, settings, `~/.openwaggle/`, and `~/.pi/`. It also leaves systemd lingering as it was. Pass `--purge-data` to also permanently delete your sessions, settings, and the rest of OpenWaggle's app data and cache folders, while still keeping `~/.openwaggle/` and `~/.pi/`. It asks a separate confirmation before deleting anything, except with `--yes` or `--json`, which delete without asking. With `--yes`, uninstall stops the Session Host only when no agent runs are active; otherwise it removes nothing and exits with status `6`. See [Command line](/docs/developer-workflow/command-line) for all options and [Data and file locations](/docs/reference/data-locations) for every path.
