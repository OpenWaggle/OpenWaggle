---
status: proposed
---

# A standalone Linux Host installs from a verified tarball and starts at boot as its user

ADR 0079 gives servers a standalone Session Host that installs without a display, starts at boot, runs as the person who installed it and updates only when asked or when they opt in. This record decides how that build is packaged, verified, started and set up.

- **A tarball.** The standalone Host ships as a `.tar.gz` holding a bundled Node (26.15.0 today), the Host's JavaScript, its native modules (`better-sqlite3`, `node-pty`) and an `openwaggle` launcher. It is extracted into a versioned directory under `~/.local/lib/openwaggle/host/<version>` with a `current` symlink, the layout ADR 0072 chose for the Linux desktop app. An update extracts the new version beside the old one and moves `current`; a version that fails to start moves it back (ADR 0079).
- **A checksum check now, built to take more checks.** `install.sh` and the Host's updater download a release's tarball and its `SHA256SUMS.txt` over HTTPS and refuse a tarball whose SHA-256 does not match, the check T3 Code makes. Both run every install and update through one release check that holds a list of checks, so a stronger check is added as one more entry with nothing else changing; the checksum is the only entry today. A failed check installs nothing and says why; there is no override.
- **Attestations are published now and checked later.** Each release publishes GitHub artifact attestations for its Host tarballs, so a person can check one by hand with `gh attestation verify`, and every release from this one on can be checked once Hosts start to. The planned next entries are an attestation check whose signing identity is the repository `OpenWaggle/OpenWaggle`, the workflow `.github/workflows/release.yml` and the ref `refs/heads/main`, and the maintainer's approval in a protected `release` environment before the attestation step runs. Each needs its own decision when it is turned on.
- **No automatic updates yet.** ADR 0079's opt-in automatic update verifies the release's signature first, which the checksum cannot do, so it arrives with the attestation check. Until then a standalone Host updates when asked, with `openwaggle update` on the server or from a client, and tells its clients when an update is available.
- **Start at boot as a systemd user service.** The Host runs as a systemd user service of the installing account. So that it runs from boot without a login, the installer turns on lingering (`loginctl enable-linger`), which needs `sudo` once; it says so and asks. Starting, stopping, restarting and updating never need root after that. A computer without systemd gets a clear message and the command to run the Host by hand.
- **`openwaggle setup` follows the install.** `install.sh` ends by running `openwaggle setup`, which can be run again at any time: start at boot (the one `sudo` step), provider sign-in the way Pi's own CLI does it on a computer with no browser, and a check that the Host answers. Every question has a flag (`--yes`, `--no-service`) so scripts can install unattended.
- **One Host per account, and it is the desktop app's when there is one.** The standalone build and the desktop app use the same data directory and are one Environment (ADR 0080), and the boot service runs exactly one Host version. When the desktop app is installed, the service runs the app's Host: a server install with the app present installs no tarball and points the service at the app's Host, and installing the app on a computer with the standalone Host points the service at the app's Host and leaves the tarball unused. The app's updater then keeps that one Host current, and the app connects to the running Host when it opens. Removing the app offers to install the tarball so the service keeps running, or turns the service off and says so.
- **The `openwaggle` command runs on Node.** In the standalone build it runs on the bundled Node, without Electron, so a command no longer waits for Electron to start.

Usage statistics and error reports follow ADR 0046, updates with active Runs follow ADR 0047, and Linux ARM64 stays a labelled preview (ADR 0079). Nothing above is implemented yet, so this record stays `proposed` until the change that implements it lands.

## Considered Options

- **A Node single executable application.** Rejected. Native modules still have to be written to disk before they load, so it is not one file, updates and rollback still need versioned directories, and the feature is newer in Node than a plain tarball.
- **An npm package (`npm i -g`, `npx`).** Rejected. The server would need the right Node installed first and would compile or download the native modules itself, which breaks across distributions and gives up control of the Node version. OpenChamber ships this way.
- **Checking the attestation from the first release.** Deferred, not rejected. It needs the `sigstore` library in the Host, `gh` 2.49 or later or `cosign` in `install.sh` (Ubuntu 22.04 and 24.04 and Debian 12 package older `gh`), and the sigstore services at every update, and the approval it would pin did not exist yet. Neither T3 Code nor OpenChamber signs its releases. The maintainer chose the checksum now with room for the attestation and approval later.
- **A signing key the maintainer holds offline, required alongside the attestation.** Stronger, since taking over GitHub alone would not be enough, and its Ed25519 signature can be checked with `openssl` on a bare server. Rejected by the maintainer: a lost key would strand every installed Host on an old public key, and a release could not ship without the key at hand.
- **A signing key stored as a GitHub secret.** Rejected. Anyone who can run the release workflow can sign with it, so it is no safer than the attestation and adds a key that can leak.
- **A root-owned system service running as the person (`User=`).** Rejected. It is slightly harder to tamper with, but every change needs `sudo` and the Host cannot restart or update itself cleanly, while agents run as that account anyway.
- **Printing the next commands instead of a guided setup, or starting the service without asking.** Rejected. The first leaves a Host that cannot run an agent yet; the second skips explaining the `sudo` step.
- **Separate desktop and server installs with separate data.** Rejected. That is two Environments on one account, which ADR 0080 rules out.
- **The service always runs the tarball's Host and the app connects to it.** Rejected for now. The app and the tarball can then run different Host versions, and until the Compatibility window (ADR 0080) a newer app stops an older Host for its upgrade while systemd restarts it, in a loop.

## Consequences

- Until the attestation check is turned on, a person who can change a GitHub release can change its checksums too, so the checksum protects against a damaged download and not against a changed release. The docs say so and give the manual `gh attestation verify` command.
- The release workflow gains an attestation step for the Host tarballs. Its identity (repository, workflow path, `main`) is what a later check will pin, so moving the workflow or the branch then needs a release that teaches installed Hosts the new identity first.
- `install.sh` gains the server form, and the platform-floor guard reads the Host tarball.
- Lingering is a system setting. `openwaggle setup` reports it when it is off, and uninstalling the Host leaves it as it was.

## Compared with T3 Code and OpenChamber

T3 Code ships the same shape (a tarball holding one executable in `~/.t3/runtime/versions/<v>`, rollback on a failed start, a systemd user service with lingering, the `t3 up` setup wizard) and checks downloads by checksum, as this record does for now. OpenChamber ships an npm package, a Docker image and a Nix package, starts as a systemd user service without lingering, and has no setup wizard or signature check. Neither publishes attestations.
