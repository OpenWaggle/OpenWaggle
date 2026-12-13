---
name: release
description: This skill should be used when designing, implementing, reviewing, or operating OpenWaggle releases, version bumps, changelog/GitHub release notes, updater channels, signing, installers, or Alpha/Beta/RC/Stable update-channel behavior.
---

# OpenWaggle Release & Versioning

Use this skill to keep OpenWaggle release behavior aligned with the v1 release policy. The policy is ADR 0040 (`docs/adr/0040-adopt-the-v1-release-policy.md`); the canonical rules are in `docs/release-and-versioning.md`. PRD #90 is closed and superseded; do not implement its release-intent files.

## Load first

Before changing release, versioning, updater, changelog, GitHub workflow, installer, signing, or Update channel behavior:

1. Read `docs/release-and-versioning.md` and ADR 0040. Read ADR 0032 for Build identity and Build channel.
2. Use the `CONTEXT.md` terms **Build channel** (the installed artifact's stage), **Update channel** (the user's saved update selection), **Compatibility promise**, **Covered surface**, and **Release blocker**.
3. Inspect the current `release.yml`, `scripts/app-release-state.ts`, `scripts/app-release-promotion.ts` (the promotion guard's pure decisions), `src/main/update-feed.ts`, `src/main/updater.ts`, `scripts/prepare-update-channel-metadata.ts`, `scripts/install.sh`, and the Settings About/Updates UI before editing.
4. Preserve `AGENTS.md` rules: no commits without approval, no unknown-work reverts, Electron QA for renderer/preload/IPC changes, and `grill-with-docs` for any new release decision.

## Release domains

OpenWaggle has two independent release domains:

- The **App release workflow** publishes desktop artifacts and update metadata. Its release intent is the Conventional Commit subject of merges to `main`.
- The **npm package workflow** publishes the packages under `packages/*` through Release Please with path-scoped Conventional Commits.

Do not let package releases drive the desktop app version, and do not let package GitHub Releases become the repository's "Latest" release.

## App release core policy

Keep automation, but keep publication approval explicit. Every generated desktop app release PR stays open until a maintainer or explicitly authorized human merges it; the workflow never merges its own release PR and never depends on a ruleset bypass.

## Runtime/SDK agnosticism

Keep release policy independent of any one runtime, CLI, or SDK. The v1 train is not tied to one runtime; `/release` must remain reusable if OpenWaggle later supports or switches to another runtime integration.

- Describe release readiness in product terms: launch, provider/auth/model selection, project selection, prompt execution, streaming/tool rendering, persistence, sessions, branching, install/update, and blocker status.
- Do not encode Pi-specific terms, files, adapters, or SDK behaviors into release policy unless the task is explicitly about the Pi implementation.
- Keep runtime-specific implementation details in runtime integration skills/docs, not in `/release`.
- If a future CLI/SDK becomes part of OpenWaggle, apply the same Alpha/Beta/RC/Stable, changelog, updater, and UI policies to that integration.

## Npm package policy

The canonical package policy lives in `docs/release-and-versioning.md` and ADR-0008.

- Publish `@openwaggle/extension-sdk`, `@openwaggle/extension-react`, `@openwaggle/waggle-core`, and `@openwaggle/pi-waggle` with independent semver versions through one Release Please manifest workflow.
- Use one coordinated Release Please PR, package-specific changelogs, component-qualified tags, and one GitHub Release per package version.
- Treat release-eligible Conventional Commits that touch `packages/<name>/**` or an affected package's canonical generated documentation source as direct package release intent. Unrelated app, website, documentation, fixture, and workflow-only changes do not release npm packages.
- Require Conventional Commit pull request titles for squash safety. Keep repository merge commits disabled while preserving squash for one-intent PRs and rebase for mixed-intent PRs whose commits carry separate release impacts. Do not exempt generated revert subjects from explicit release intent; write reverts as `revert(scope): ...`.
- Let the Release Please `node-workspace` plugin patch-bump `extension-react` when `extension-sdk` changes and `pi-waggle` when `waggle-core` changes.
- Keep the Release Please PR merge as the explicit human or authorized-agent release decision. Never auto-merge release PRs and never depend on a ruleset bypass.
- Require an always-present `Package Release Gate`. A PR that changes packages runs the Package Consumer Rehearsal (Node 22.19, npm/pnpm/Yarn/Bun and browser consumers of the packed tarballs); one that changes the website or docs runs the Website & Docs Rehearsal (Node 24). A rehearsal skipped because its paths did not change passes the gate. Run consumer tools outside the repository: pnpm refuses a directory whose `package.json` pins Bun. The Release Please PR builds and attests the final-version tarballs once.
- Pin the local Release Please runtime to the exact version embedded in the immutable action revision. Verify the version in that revision's `dist/index.js`, not from dependency metadata, and update the pin, lockfile, central contract, workflow SHA, tests, and workflow hash together.
- Authors prepare future major.minor package guides under `website/src/content/package-docs-next/<package>/` without modifying published lines. Before exact-head Release Please CI, run `bun run package-docs:update` on the generated release branch, promote that pending source, and commit the new versioned line. Exact-head CI must validate that synchronized commit, not the pre-generation head.
- After merge, do not rebuild, test, or generate docs. Verify and publish the exact PR tarball by Git tree, SHA-256, provenance, OIDC identity, dependency state, and unpublished version through npm Trusted Publishing. Do not use `npm stage publish`, `NPM_TOKEN`, `NODE_AUTH_TOKEN`, or another long-lived npm credential.
- Create the immutable package tag after npm accepts the exact version; create the GitHub Release only after that npm version is resolvable.
- Publish base packages before dependents: `extension-sdk` before `extension-react`, and `waggle-core` before `pi-waggle`.
- Require Node.js `>=22.19.0` for all four packages. Validate consumers on Node 22.19+ and Node 24; publish with Node 24 and a pinned npm CLI that supports trusted publishing.
- Bootstrap npm package records only through the documented one-time `0.0.0-bootstrap.0` flow. Real versions, beginning with `0.1.0`, publish only through GitHub OIDC with provenance.
- Recovery reruns resume one exact attested release-candidate artifact and publish only a missing matching version; they never rebuild it.
- The namespace bootstrap must verify repository merge modes, patch only the three owned merge-mode fields when they drift, and verify merge commits are disabled while squash and rebase remain enabled.
- Deprecate a bad published version and release a fix. Do not overwrite or routinely unpublish immutable package history.

## Version train

- The `0.x` trains end without a Stable release. The first Stable release is `1.0.0`.
- The `1.0.0` line starts at `1.0.0-beta.1`, the first signed macOS build. There is no `1.0.0-alpha.N` stage.
- Train: `1.0.0-beta.N` -> `1.0.0-rc.N` -> `1.0.0`.
- Stage jumps use the Release workflow's `target_version` dispatch from `main`; it opens an ordinary release PR. Pass the bare version (`1.0.0-rc.1`, no leading `v`). Pause `feat:`/`fix:` merges to `main` until that PR merges: a merge in between opens a competing release PR for the current stage. To recover, close the competing PR and dispatch again from the new `main`.

Meanings:

- Beta: opt-in validation; remaining v1 work lands here.
- RC: release-candidate freeze; release-blocker fixes only.
- Stable: normal/default users.

## Compatibility promise

From `1.0.0`, breaking a Covered surface requires the next major version. Covered: user data (forward migration within a major, no downgrades), the `hive`, `access`, `schedules`, `agents`, `mcp`, `recovery`, `status` and `host` CLIs and their machine output, plus `update --check --json`, which `install.sh` reads (additive fields allowed), CLI error kinds and exit codes (a code keeps its kind), the watch and `run --jsonl` event records except Pi transport bodies (ADR 0063), Session Control over the OpenWaggle MCP server (keep existing contract versions' semantics), the Agent-definition schema, Scheduled tasks (their contract, `schedules:*` capabilities, `openwaggle schedules` CLI, agent tool actions, and Background start), and supported platforms (macOS 13.4+, Windows 10+ x64, Linux x64 with glibc 2.35+). Not covered: the extension host contract (follows `@openwaggle/extension-sdk` semver), Pi-owned resources, UI layout, copy, defaults, and keybindings. Retire a covered field by shipping its replacement beside it and removing it only in the next major.

Raising a stated platform minimum is breaking unless the OS vendor has ended support for that version or the Electron/Chromium upgrade that drops it is needed to stay on a supported Electron line; such a raise ships in a minor with release notes that name it, announced in the previous release's notes when possible. `LSMinimumSystemVersion` stays 12.0 so auto-updated macOS 12 installs still launch (12 to 13.3 is unsupported; onnxruntime needs 13.4). The thresholds live in `scripts/supported-platform-floor.ts`; `scripts/check-native-platform-floor.ts` fails each release build whose native binaries need a newer OS, and the Linux build stays on `ubuntu-22.04` for glibc 2.35.

## Release intent and notes

- Conventional Commits decide whether a merge releases and, for Stable, the bump: `fix:` patch, `feat:` minor, `!`/`BREAKING CHANGE` major. On prereleases any `feat:`/`fix:` increments `N`.
- There are no `.release/changes/*` files and no `release:none` classification.
- A change that breaks a Covered surface must use a `!` title. A CI guard for this is planned post-v1 (#259).
- Every release PR writes its `## [X.Y.Z] - YYYY-MM-DD` entry in the root `CHANGELOG.md` from the Conventional Commits since the previous `v*` tag (`scripts/app-release-notes.ts`, `scripts/app-release-tree.ts`, ADR 0070), and the GitHub Release publishes it. The website renders the file at `/changelog/`.
- Hand-written notes go under `## [Unreleased]` on `main`; a Stable release PR moves them into its entry, a prerelease leaves them. A new major `X.0.0` waits for them (notice on a merge, failure on a dispatch). The `1.0.0` notes for the whole v1 train live there until `1.0.0`.
- The release PR changes exactly `package.json` and `CHANGELOG.md`; the workflow verifies that tree by building it again and overwrites hand edits at the next sync.
- Product-impacting PRs include reviewer-facing release notes in the PR body.

## v1 scope and release blockers

`1.0.0-rc.1` requires: macOS signing and notarization in the release workflow (#253), RC delivered to Beta and Alpha (#254), the update restart rules below (#255), relaunch after install (#256), the RC promotion guard (#257), Stable-only GitHub "Latest" (#261), Scheduled tasks shipped in a Beta build (ADR 0057, ADR 0058), docs and this skill matching the policy, and no open release blocker. `1.0.0` also requires the curated changelog (#258). Everything else is post-v1. Track RC-blocking work in the `v1.0.0` milestone and defects with the `release-blocker` label.

A **Release blocker** loses user data, prevents launch, or blocks updating. It blocks entering RC; during RC it cuts `rc.N+1` and restarts the 7-day window. Intact data shown incorrectly is not a release blocker.

## RC freeze and promotion

- During RC, `main` is frozen for app code: merge only release-blocker fixes.
- Stable promotion fails closed unless `main` matches the last published RC's tree except the root `package.json` version and `website/**` (but not the bundled `website/src/content/docs/**`), `docs/**`, `.agents/**`, and top-level `*.md` (but not `THIRD_PARTY_NOTICES.md`, which ships in the app); renames count on both sides. The last published RC is the newest `vX.Y.Z-rc.N` tag with a non-draft GitHub release, read from the GitHub API (a failed read fails the guard), because the tag is pushed before the builds run and a failed build leaves a tag without a release. A new major (`X.0.0`) requires a published RC, and a minor or patch with rc tags but no published RC fails too. The guard blocks promotion, not merges.
- RC and Stable versions fail in the version job when the macOS signing secrets are missing, before any release PR or tag exists.
- Promote after a 7-day RC window with no open release blocker.

## After 1.0.0

One release line: merges prepare the next Stable version and the maintainer sets cadence by merging the release PR. There is no rolling Beta and no maintenance branch. Open a Beta/Alpha line (for example `1.2.0-beta.1`) only by explicit dispatch for a risky minor or a new major train, and only when it is expected to be promoted within about a week; while it is open, Stable fixes ship through that prerelease and its promotion.

Once `1.0.0` Stable is published, the maintainer submits it to winget by hand with `komac` (signing Microsoft's CLA on that pull request); later Stable versions come from the community bot. The Homebrew tap needs no step. See Package managers below.

## Package managers

ADR 0078; the canonical rules are "Package Managers" in `docs/release-and-versioning.md`.

- Homebrew: one macOS cask, `openwaggle`, in `OpenWaggle/homebrew-tap` (`brew install openwaggle/tap/openwaggle`). An hourly workflow in the tap reads the published releases, checks DMG hashes against `SHA256SUMS.txt`, and commits bumps with the tap's own `GITHUB_TOKEN`. The cask follows `install.sh`'s default channel, sets `auto_updates true`, has no `binary` stanza, and refuses uninstall, reinstall and upgrade while agent runs are active (`status --json`, SIGTERM to the window's Foreground process, then `host stop --update --if-idle`). A reinstall refuses to install a version older than the installed app, naming both; from Homebrew 7.0.17 every `brew upgrade` already skips such an app, and before that the cask refuses it too. Homebrew 6.0.0+ upgrades an `auto_updates` cask on a plain `brew upgrade` when the bundle version is older than the cask's. The checks are a `generated_script` run by `uninstall early_script:` (Homebrew 6.0.13+), not a Ruby `uninstall_preflight`, which Homebrew 7.0.0 deprecated. Its `zap` stanza and the data locations page's "Homebrew uninstall" section change together.
- winget: from `1.0.0` Stable only, never prereleases. First submission by hand with `komac`, then the community bot; resubmit by hand if the bot lags or stops.
- Scoop, Homebrew on Linux, the AUR and nixpkgs are not offered.

## Platform trust

- macOS Developer ID signing and notarization block `1.0.0` and must run before the first RC. Both the apps and the DMGs are signed, notarized and stapled; the DMG notarization lives in `patches/dmg-builder@26.17.0.patch`, so re-create it when dmg-builder changes version. The identity is an individual Apple Developer membership; changing the signing team later can force a manual macOS reinstall.
- The first signed macOS build was `1.0.0-beta.1`; moving to it from an unsigned `0.x` build may need a one-time manual reinstall.
- Windows signing is post-v1 (#49). Linux AppImage is not signed.

## Update channels

User-selectable Update channels are exactly Stable, Beta, and Alpha. RC is not a separate channel.

```txt
Stable -> stable
Beta   -> beta, rc, stable
Alpha  -> alpha, beta, rc, stable
```

- The app selects the newest eligible non-downgrade release itself (`src/main/update-feed.ts`) and points a generic feed at that release; release packaging writes the metadata aliases each eligible channel reads.
- Channel changes affect future updates only and never permit a downgrade.
- `install.sh` and `openwaggle update --version` refuse a version older than the installed one with exit 2, before anything is downloaded, quit, or stopped; the installed version reinstalls.
- The desktop app, `openwaggle update`, and `install.sh` share one saved Update channel. Exact versions are one-time installs.
- `install.sh` (`curl -fsSL https://openwaggle.ai/install | bash`) changes the saved channel only with `OPENWAGGLE_CHANNEL`, as `openwaggle update --channel` does. A re-run without it reads `savedChannel` from the installed app's `openwaggle update --check --json` (also present on its error envelope when only the release check failed; 60 s limit), installs from that channel, and writes no intent; a kept channel with no release reports up to date and exits 0; a fresh install, an installed version up to `1.0.0-beta.37`, an unknown installed version, or a failed read saves the default (Stable once it exists, otherwise Beta). The Linux installed version is the newer of the `version` file and `X-AppImage-Version`, since in-app updates replace the AppImage in place.
- A build with no saved choice defaults to its own prerelease stream; an RC build defaults to Beta.
- Switching into Alpha requires confirmation every time.
- Build channel (installed artifact) and Update channel (saved preference) are separate; never infer the Update channel from the installed version once a choice exists.

## Update restart and relaunch

- Check automatically; download in the background; installing is always a user action: **Restart to update**, `openwaggle update`, or the install script (`curl … | bash`). An ordinary quit never installs.
- An update restart never silently interrupts an agent run, except one started while the update already shows as installing, which the Host interrupts at its stop deadline (ADR 0047). With active runs anywhere in the Session Host, offer **Restart when idle** (default), **Restart now**, and **Cancel**. Restart when idle waits with no timeout and counts runs started later; the update action shows how many runs it waits for and keeps **Restart now** available. Restart now records runs as interrupted.
- With no active runs, restart immediately without a dialog.
- Restart now stops active runs and compactions through normal cancellation (30 s settle wait) before installing. Restart when idle survives update re-checks.
- Every install stops the detached Session Host the same way before the app is replaced, for all three actions (ADR 0047): it runs from the bundle, Squirrel.Mac refuses ("App Still Running") while any bundle process lives, and a surviving Host keeps serving old code. The `local-host-v1` stop carries `purpose: 'update'`; the Host gives it a 10 s deadline, then interrupts remaining Runs (3 s settle) and exits, and returns its pid. The desktop app waits up to 20 s (10 + 3 + 7 s exit budget) for that pid on macOS and only requests the stop on Windows and Linux. `openwaggle host stop --update` is the terminal form: it asks about active Runs on the terminal (wait, stop now, cancel), leaves a Host owned by an open desktop app alone, and always waits for the pid. `install.sh` quits the window, runs it from the installed version (gated by the installed version: `Info.plist`, the `version` file beside the AppImage, or `X-AppImage-Version` extracted from the AppImage; never a pre-beta.1 or unknown build, which may open its window for unknown commands), then replaces the app (cancel or Ctrl-C reopens the app; an older CLI gets a bounded plain `host stop --wait`; a Host that another client keeps restarting blocks the macOS install). `openwaggle update` runs it in-process before the Windows and Linux updaters, after the download is verified, with `autoInstallOnAppQuit` off so a signal can never install. Signals during the stop exit 130. A normal quit keeps the Host.
- The app shows **Installing** immediately and records the attempt. An installer error or a 3 min watchdog puts the update back to ready with the reason; the next launch reports an update that did not install, naming a still-running `openwaggle` process when ShipIt's log shows one.
- Install with `quitAndInstall(isSilent: true, isForceRunAfter: true)`, following `pingdotgg/t3code`: silent on Windows, relaunch on every platform.
- Re-read the authoritative Update channel before installing.
- Fresh installs: NSIS launches the app; the macOS `.dmg` stays drag-to-Applications (no `.pkg`); `install.sh` launches the app unless there is no graphical session or `--no-launch` is passed, quitting the running desktop window (the `Foreground` process; the Session Host is `UIElement`) first; `openwaggle update` never installs under a running desktop app (a channel update defers to Restart to update, an exact `--version` refuses) and never opens a window; on macOS it installs through the bundled installer because Squirrel.Mac always relaunches.

## GitHub Releases

- Prereleases are GitHub prereleases. Only plain `X.Y.Z` app releases may be the repository's "Latest" release; package releases use `--latest=false` (#261).
- Never retag a prerelease or edit a GitHub release to simulate promotion.
- Upload assets to a draft release, verify it with `scripts/verify-release-assets.ts`, and publish only after that; a published release without its metadata makes update checks 404.
- Fail closed when version, tag, release classification, or update metadata is inconsistent.
- Announce a release on Discord only from the `announce` job after it is published, never from the publishing job: a Discord failure must not touch the release (docs/release-and-versioning.md, "Release announcements").

## Implementation guidance

- Keep pure version parsing, eligibility, and selection logic free of Electron and covered by unit tests.
- Keep Electron updater integration in main-process code behind typed IPC; renderer components use typed preload APIs.
- Validate runtime data at boundaries with shared schema helpers.
- Release workflow changes need their contract tests (`app-release-workflow` tests) updated in the same change.
- Run Electron QA after renderer, preload, IPC, or updater changes.

## Do not do

- Do not add release-intent files or a `release:none` classification.
- Do not publish Beta or RC builds to Stable users, or Alpha builds to Beta users.
- Do not support downgrades.
- Do not promote Stable from content that differs from the last published RC.
- Do not open a rolling Beta or maintenance branch without a new decision.
- Do not create a side-by-side Canary app without a new decision.
- Do not require scripts or manual downloads as the primary Beta/Alpha opt-in UX.
- Do not make a release decision without running `grill-with-docs`.
- Do not add a job, a step or a cross-repository secret to `release.yml` to publish the Homebrew cask or a winget manifest, and do not add a Scoop manifest (ADR 0078).
- Do not document winget in user docs before `1.0.0` is in it.
