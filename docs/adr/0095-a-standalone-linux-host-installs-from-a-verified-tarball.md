---
status: proposed
---

# A standalone Linux Host installs from a verified tarball and starts at boot as its user

ADR 0079 gives servers a standalone Session Host that installs without a display, starts at boot, runs as the person who installed it and updates only when asked or when they opt in. This record decides how that build is packaged, verified, started and set up.

- **A tarball.** The standalone Host ships as a `.tar.gz` holding a bundled Node (26.15.0 today), the Host's JavaScript, its native modules (`better-sqlite3`, `node-pty`) and an `openwaggle` launcher. It is extracted into a versioned directory under `~/.local/lib/openwaggle/host/<version>` with a `current` symlink, the layout ADR 0072 chose for the Linux desktop app. An update extracts the new version beside the old one and moves `current`; a version that fails to start moves it back (ADR 0079).
- **Nothing unverified installs.** Each release publishes GitHub artifact attestations for its tarballs. Before it installs an update, the Host verifies the tarball's attestation in-process with the `sigstore` library and accepts it only when the signing identity is the repository `OpenWaggle/OpenWaggle`, the workflow `.github/workflows/release.yml`, the ref `refs/heads/main`, and the protected release environment that already waits for the maintainer's approval. A missing, failing or unreachable check refuses the update with a message that says why; there is no override. `SHA256SUMS.txt` stays, against corrupted downloads.
- **The first install is verified too.** `install.sh` cannot run `sigstore`, so it runs `gh attestation verify` (or `cosign`) with the same identity before it extracts anything. When neither tool is installed it offers, after saying what and why, to install `gh` from the system's package manager, whose packages the distribution signs. If the person declines or the check fails, nothing is installed. The docs publish the same command for checking a download by hand. The trust that remains is the person's first download of `install.sh` over HTTPS.
- **Start at boot as a systemd user service.** The Host runs as a systemd user service of the installing account. So that it runs from boot without a login, the installer turns on lingering (`loginctl enable-linger`), which needs `sudo` once; it says so and asks. Starting, stopping, restarting and updating never need root after that. A computer without systemd gets a clear message and the command to run the Host by hand.
- **`openwaggle setup` follows the install.** `install.sh` ends by running `openwaggle setup`, which can be run again at any time: start at boot (the one `sudo` step), provider sign-in the way Pi's own CLI does it on a computer with no browser, and a check that the Host answers. Every question has a flag (`--yes`, `--no-service`) so scripts can install unattended.
- **One Host per account.** The standalone build and the desktop app use the same data directory and are one Environment (ADR 0080). When the desktop app is already installed for the account, the server install adds no second Host: it turns on start at boot for the Host the app already has, and the app connects to that running Host when it opens. Removing one install leaves the other working.
- **The `openwaggle` command runs on Node.** In the standalone build it runs on the bundled Node, without Electron, so a command no longer waits for Electron to start.

Usage statistics and error reports follow ADR 0046, updates with active Runs follow ADR 0047, and Linux ARM64 stays a labelled preview (ADR 0079). Nothing above is implemented yet, so this record stays `proposed` until the change that implements it lands.

## Considered Options

- **A Node single executable application.** Rejected. Native modules still have to be written to disk before they load, so it is not one file, updates and rollback still need versioned directories, and the feature is newer in Node than a plain tarball.
- **An npm package (`npm i -g`, `npx`).** Rejected. The server would need the right Node installed first and would compile or download the native modules itself, which breaks across distributions and gives up control of the Node version. OpenChamber ships this way.
- **A signing key the maintainer holds offline, required alongside the attestation.** Stronger, since taking over GitHub alone would not be enough, and its Ed25519 signature can be checked with `openssl` on a bare server. Rejected by the maintainer: a lost key would strand every installed Host on an old public key, and a release could not ship without the key at hand.
- **A signing key stored as a GitHub secret.** Rejected. Anyone who can run the release workflow can sign with it, so it is no safer than the attestation and adds a key that can leak.
- **Checksums over HTTPS only.** Rejected. Whoever can change a release can change its checksum list too. T3 Code installs this way.
- **Trusting HTTPS for the first install and verifying only updates.** Rejected for the first install: the maintainer chose to verify everything that can be verified.
- **A root-owned system service running as the person (`User=`).** Rejected. It is slightly harder to tamper with, but every change needs `sudo` and the Host cannot restart or update itself cleanly, while agents run as that account anyway.
- **Printing the next commands instead of a guided setup, or starting the service without asking.** Rejected. The first leaves a Host that cannot run an agent yet; the second skips explaining the `sudo` step.
- **Separate desktop and server installs with separate data.** Rejected. That is two Environments on one account, which ADR 0080 rules out.

## Consequences

- `sigstore` becomes a dependency of the Host (approved for this change) and gets a line in `DEPENDENCIES.md`.
- The release workflow gains an attestation step for the Host tarballs, and its signing identity becomes part of the Compatibility promise: changing the workflow path, branch or environment needs a release that teaches installed Hosts the new identity first.
- An update needs the sigstore services to be reachable. A server that cannot reach them stays on its current version and says why.
- `install.sh` gains the server form, the attestation check and the `gh` offer, and the platform-floor guard reads the Host tarball.
- Lingering is a system setting. `openwaggle setup` reports it when it is off, and uninstalling the Host leaves it as it was.

## Compared with T3 Code and OpenChamber

T3 Code ships the same shape (a tarball holding one executable in `~/.t3/runtime/versions/<v>`, rollback on a failed start, a systemd user service with lingering, the `t3 up` setup wizard) and verifies downloads by checksum only. OpenChamber ships an npm package, a Docker image and a Nix package, starts as a systemd user service without lingering, and has no setup wizard or signature check.
