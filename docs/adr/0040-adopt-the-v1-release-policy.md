# Adopt the v1 Release Policy

Status: accepted

Amended 2026-10-24: Scheduled tasks are a Covered surface (see the Amendment below).

Amended 2026-10-25: Supported platforms have stated minimums, and a vendor end of support can raise one in a minor version (see the Amendment below).

Amended 2026-11-09: The Sessions/Delegations/Access CLIs are the Hive and Access CLIs (ADR 0063 later lists every covered CLI), and the promotion guard compares Stable with the last published RC (see the Amendment below).

Amended 2026-11-17: Release PRs write every release's `CHANGELOG.md` entry, and Stable no longer waits for a hand-written one ([ADR 0070](0070-release-prs-write-the-changelog.md)).

Amended 2026-12-07: The standalone Session Host blocks `1.0.0-rc.1` ([ADR 0079](0079-the-session-host-becomes-a-standalone-program-that-owns-machine-work.md); see the Amendment below).

Refines ADR 0032 (Coexisting Build Identities and Channel-Keyed Updates). Supersedes the release-intent design in PRD issue #90.

OpenWaggle had published only prerelease builds (`0.x-alpha.N`), and its docs disagreed about the target: the release docs planned a Stable `0.4.0`, while PRD #90 planned a governed `1.0.0` train with custom release-intent files. We are shipping v1, so we fixed the policy that the release workflow, updater, and docs must follow. The full rules live in `docs/release-and-versioning.md`.

## Decision

- **The first Stable release is `1.0.0`.** The `0.x` trains end without a Stable release. The `1.0.0` line starts at `1.0.0-beta.1`, ideally the first signed macOS build; there is no `1.0.0-alpha.N` stage, because the `0.x` alpha builds served that purpose.
- **Semver becomes a Compatibility promise at `1.0.0`.** Breaking a Covered surface (user data, the Sessions/Delegations/Access CLIs and their machine output, Session Control over the OpenWaggle MCP server, the Agent-definition schema, supported platforms) requires a major version. The extension host contract follows the extension SDK's own semver, and Pi-owned resources follow Pi; neither is covered by the app version.
- **Conventional Commits remain the app's release intent.** We do not build #90's `.release/changes/*` files or `release:none` classification. A breaking change needs a `!` title. Stable releases get a hand-written `CHANGELOG.md` entry reused as the GitHub Release notes; prereleases keep generated notes. (Superseded by ADR 0070: the release PR writes every entry.)
- **macOS signing and notarization block `1.0.0`** and must run before the first RC; the identity is an individual Apple Developer membership. Windows signing is post-v1.
- **RC reaches Beta and Alpha Update channels automatically**, so the RC validation window is exercised by real users.
- **One release line after `1.0.0`.** Merges prepare the next Stable version; a Beta/Alpha line opens only by explicit dispatch and should be promoted within about a week. There is no rolling Beta and no maintenance branch.
- **RC is frozen by a promotion guard.** Stable promotion fails closed unless `main` matches the last RC tag apart from the version and non-app paths.
- **Update restarts never silently interrupt agent runs.** With active runs, the user chooses Restart when idle (default), Restart now, or Cancel. Updates download in the background, install silently, and force a relaunch, following `pingdotgg/t3code`; `install.sh` launches the app after a desktop session install.

## Considered Options

- **Stable `0.4.0` before `1.0.0`** — rejected: two "first stable" moments, and a `0.x` Stable makes no compatibility promise.
- **#90's custom release-intent system** — rejected for v1: a second classification layer beside the Conventional Commits that Commit Policy already enforces, and it still relies on a human classifying breaks correctly. A CI check that fails when a covered-surface contract changes without a `!` title is the planned post-v1 guard instead.
- **Rolling Beta or Chrome-style trains after v1** — rejected: urgent Stable fixes would need maintenance branches and backports.
- **t3code-style promotion of the exact validated commit** — deferred: Stable's version commit would not be on protected `main`, which conflicts with the human-merged version-PR model (ADR 0033 kept it deliberately). The RC freeze guard gives the same-source guarantee with a small check.
- **t3code's update UX (click to download, always-confirm, no waiting)** — rejected in favour of background download and Restart when idle, which better protects agent work; t3code's rule of stopping running work before install is adopted as stopping active runs through normal cancellation.

## Consequences

- The release docs, release skill, ADR 0032, and `CONTEXT.md` Update-channel language must match this policy before the first RC.
- `main` is frozen for app code for at least the 7-day RC window.
- macOS users on unsigned builds will likely need one manual reinstall to reach the first signed build, planned during Beta.
- Changing the Apple signing team later may cost macOS users another manual reinstall.

## Amendment (2026-10-24): Scheduled tasks are a Covered surface

Scheduled tasks (Heartbeats and Launch schedules, [ADR 0057](0057-the-session-host-runs-scheduled-tasks.md) and [ADR 0058](0058-scheduled-tasks-are-host-records-not-files.md)) shipped in `1.0.0-beta.23` (#335), which also added this rule to `docs/release-and-versioning.md`. From `1.0.0` their contract, `schedules:*` capabilities, `openwaggle schedules` CLI, agent tool actions, and Background start are Covered surfaces too, beside the list in the Decision. `1.0.0-rc.1` also requires that they shipped in a Beta build.

## Amendment (2026-10-25): Supported platform minimums

The Decision made supported platforms a Covered surface, and the compatibility table called raising a minimum OS version breaking, but no minimum was ever stated. QA of the `1.0.0-beta.25` artifacts found the real floors. The macOS executable and Electron frameworks need macOS 12.0, but the onnxruntime binaries that semantic Session search and voice input load on demand need 13.4. On Linux, `node-pty` was built on Ubuntu 24.04 and needed glibc 2.38, so the terminal and Project Actions failed on Ubuntu 22.04 and Debian 12.

From `1.0.0` the minimums are the oldest versions on which every feature works: macOS 13.4 on Apple silicon and Intel, Windows 10 on x64, and Linux x64 with glibc 2.35 (Ubuntu 22.04, Debian 12, Fedora 36 or later). `LSMinimumSystemVersion` stays 12.0 so an auto-updating macOS 12 install never ends up with an app that will not launch; macOS 12 through 13.3 still opens the app but is unsupported. The Linux release build runs on Ubuntu 22.04, and a release guard (`scripts/check-native-platform-floor.ts`, thresholds in `scripts/supported-platform-floor.ts`) fails any build whose packaged native binaries need a newer OS.

Raising a stated minimum stays breaking, except when the OS vendor has ended support for that version (Apple no longer ships security updates for it, Microsoft's end of support, or the distribution's end of standard support), or when the Electron or Chromium upgrade that drops it is needed to stay on a supported Electron line. Such a raise ships in a minor version with release notes that name it, announced in the previous release's notes when possible. The rules are in `docs/release-and-versioning.md`, "Supported platform minimums".

## Amendment (2026-11-09): Hive and Access CLIs, and the last published RC

The Decision lists "the Sessions/Delegations/Access CLIs" as a Covered surface. Those commands now ship as `openwaggle hive` and `openwaggle access`, so that entry means the Hive and Access CLIs and their machine output, as `CONTEXT.md` says. This rename did not change the promise. [ADR 0063](0063-cli-machine-output-contract.md) later settled the machine-output contract and lists every covered CLI; `docs/release-and-versioning.md` holds the current list.

"The last RC tag" in the promotion guard now means the last published RC: the newest `vX.Y.Z-rc.N` tag with a published GitHub release. The release workflow pushes the tag before the builds run, so a tag can exist for a build that never shipped (`v1.0.0-beta.33` through `beta.35`). Comparing Stable with such a tag would let it promote content that no RC user ran. The workflow reads the release list from the GitHub API and fails closed when it cannot. `THIRD_PARTY_NOTICES.md` also counts as app content although it is a top-level Markdown file, because the app ships it.

Later minors and patches may still release straight to Stable, but only when they have no RC tags. A minor or patch with `X.Y.Z-rc.N` tags and no published RC fails the guard, so an RC train whose builds never shipped cannot drop its freeze unnoticed. Publish an RC, or delete the stray tags to release without one.

## Amendment (2026-12-07): the standalone Session Host is a v1 blocker

[ADR 0079](0079-the-session-host-becomes-a-standalone-program-that-owns-machine-work.md) moves stored credentials off Electron `safeStorage` and changes how the Session Host starts. Both touch user data and the update path, so doing it after `1.0.0` would need a `2.0.0`. The standalone Host therefore has to ship in a Beta build before `1.0.0-rc.1`, and `docs/release-and-versioning.md` lists it with the other blockers. The standalone build is supported on Linux x64 at the app's stated minimum. Its Linux ARM64 build is a preview and not a supported platform. The rest of remote access ([ADR 0080](0080-clients-reach-environments-over-the-network-in-stages.md), [ADR 0081](0081-openwaggle-portal-is-a-closed-hosted-service-that-introduces-clients-to-environments.md)) is post-v1 and ships as minor releases. Its Compatibility window joins the Compatibility promise when an Environment can first be reached over the network.
