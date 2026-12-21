---
status: accepted
---

# Extensions are installed from npm, git, a zip or a folder, listed by their authors, and trusted by installing

Date: 2026-12-20

OpenWaggle extensions could only be installed by copying a folder into a project or the app data folder, then going through up to five steps: approve the build, Trust, Enable, Reload, and approve every update. There was no way to find an extension. The Memory work (issue #622, decision Q28) made this urgent: the Obsidian vault provider moves out of the app into a first-party extension written only against the public provider contract, as the reference for third-party memory extensions. That only works if installing an extension is as easy as choosing a built-in option.

Pi installs packages from npm, git, a URL or a path (`pi install`), asks nothing, and its catalog at pi.dev/packages is an npm search for the `pi-package` keyword that authors add themselves. OpenChamber installs from a git URL, a zip or a folder, shows one permissions dialog, ships Built-in extensions with the app, and keeps a hand-curated directory on its website, grouped by category. Neither has a list inside its app.

## Decision

- **Install sources.** An extension installs from npm (`npm:@scope/name@version`), git (`git:host/owner/repo@tag` or an https or ssh URL with an optional `#ref`), a `.zip`, or a folder. Settings > Extensions has an install box that takes any of them. A folder install runs from that folder, for development; every other source is copied into OpenWaggle's data folder.
- **The `openwaggle` command installs too**, as `pi install` does: `openwaggle extensions install|list|update|remove <source>`, with `--project` to install for one project (Pi's `-l`).
- **Installing is trusting. Extensions run at the user's own risk.** Trust, build approval, Enable-before-use, Reload and update approval are removed. Installing turns the extension on and runs its build if it has one. An update applies without a question; a pinned version stays pinned. A project's extensions load when the project is opened, as its Pi packages already do (ADR 0051). Each extension keeps **Disable** and **Remove**. The docs and the Browse view say plainly that an extension runs code on your computer with your permissions.
- **The manifest still limits what an extension can use.** An extension cannot use a capability, storage or network origin its manifest does not declare. That is the contract, not a question to the user. Its card lists them for information.
- **Authors list their own extensions; OpenWaggle reviews nothing.** An extension is listed when its npm package has the keyword `openwaggle-extension`, or its GitHub repository has the topic `openwaggle-extension`, and it has a valid `openwaggle.extension.json`. Its manifest names one category from a fixed set (OpenChamber-style, for example Memory, Workflow, Usage, Providers, DevOps, Preview & files, Agent setup, Themes); an unknown or missing category is shown as Other.
- **Every extension links to the repository it lives in.** The installed-extension record keeps the repository URL (npm: package.json `repository`; git: the clone URL; zip or folder: the manifest's or package.json's repository when there is one), `openwaggle extensions list` returns it, and the extension's card links to it. Added by the maintainer on 2026-12-20.
- **One list, built on a schedule.** A GitHub Action in this repository searches npm and GitHub every few hours, keeps packages with a valid manifest, lists an extension published in both places once (matched by manifest `id`, installed from npm), drops anything on a small block list, and publishes `extensions.json` with the website. The website's extensions page is built from it, and the app's **Browse** view in Settings > Extensions fetches it, falling back to a copy shipped with each release when offline. A new extension appears within a few hours. A git-only extension without the topic is not listed but installs from its URL.
- **Every entry links to its repository and shows its popularity.** The job keeps the repository URL (a package without one is not listed), GitHub stars, npm downloads for the last 30 days, the last update and the first publication. Browse and the website show stars and downloads, sort by Most popular (stars, the default), Most downloaded, Recently updated, Newest or A–Z, and switch between a list and a grid.
- **Only OpenWaggle extensions are listed.** Pi packages are not. The page and the Browse view link to pi.dev/packages, and the docs say that a Pi extension keeps working in OpenWaggle except for anything drawn with Pi's terminal UI, which needs a desktop renderer.
- **OpenWaggle's own extensions are not pre-installed.** They are published from this repository under `@openwaggle/` with npm provenance (ADR 0008, 0009) and shown in Browse as **By OpenWaggle**.
- **Labels state facts, never a review.** OpenWaggle reviews no extension. Besides **By OpenWaggle**, an entry is marked **Verified publisher** when the list job confirms its npm package has provenance linking it to the public repository it lists, so it was built from that code. Any author earns it by publishing with provenance; nobody at OpenWaggle does anything by hand. Every other entry shows only its author, repository, stars and downloads. A host surface that has a first-party extension for it may offer it in place: Settings > Memory's picker lists **Obsidian vault** with **Install**, which installs it and opens its setup.

## Considered Options

- **A full in-app marketplace with a registry service, review and signing.** Rejected for now: a backend to run and moderate, and weeks before the vault could ship. The list can grow into one later.
- **A reviewed list in this repository, added to by pull request.** Rejected: authors should not need anything from OpenWaggle to be listed.
- **The app searching npm and GitHub itself.** Rejected: GitHub's search API allows about ten requests a minute without sign-in, and the website would need its own copy of the logic.
- **Listing Pi packages too.** Rejected: Pi already has a catalog, and many Pi packages depend on its terminal UI.
- **Pre-installing first-party extensions, as OpenChamber's Built-ins.** Rejected: everyone would carry them, and they would skip the install path third parties use, so the vault would no longer be an honest reference.
- **Keeping Trust, or one permissions dialog at install.** Rejected: a person who installs an extension already decided to trust it, and opening a project already loads its Pi packages without a question.

## Consequences

- Part of ADR 0005 (Trust, consent, content-hash approval, build approval) is reversed. The Trust records, the readiness checks that depend on them, and the docs in `extending/plugins.md`, `extending/openwaggle-extensions.md` and `extending/extension-manifest.md` change with the implementation.
- A malicious extension runs as soon as it is installed. The block list is the only response OpenWaggle has after the fact, and it reaches the app on its next list fetch.
- Opening a cloned repository runs its `.openwaggle/extensions/` code, as it already runs its `.pi/extensions/`.
- The scheduled job and the published list are a new piece of the website to keep working; an outage leaves the app on the last list it fetched.
- Still open, decided with the provider contract (issue #622, slices 17 and 18): how an extension adds a choice and its setup to a host picker such as Settings > Memory, and how an extension gets a native module (SQLite) or a downloaded model.

## Implementation notes

Slices 1 and 2 of issue #671 (the install sources, the `openwaggle extensions` command and the removal of Trust) shipped together. The Settings install box, the Browse view, the scheduled list job and the website page are later slices.

- **What runs.** `src/main/extensions/runtime-eligibility.ts` decides it. A found extension with no lifecycle record is on. It runs when it is not turned off, its SDK range matches, its files are valid, a required local build succeeded for the current build inputs, its current files did not fail to load, and the project has not opted out. A lifecycle record that cannot be read keeps the extension from running (fail closed), because it may say the person turned it off.
- **Local builds.** `application/extension-auto-build-service.ts` wraps discovery: a package that needs a local build is built, one at a time, when it is found with build inputs no build has run for, and never while it is turned off. A failed build is not run again until the inputs change, or until the person turns the extension off and on. The build runner and its 10-minute limit are unchanged.
- **Load failures.** A main-process module that fails to load records the content hash that failed (`loadFailedContentHash`) instead of turning the extension off. The files run again once they change, or when the person turns the extension off and on.
- **Removed.** The `extensions:set-trusted`, `extensions:accept-update`, `extensions:approve-build` and `extensions:reload` channels, their preload and renderer calls, and the Trust, Approve and build, Approve update and Reload controls. The card shows what the manifest declares, for information.
- **The manifest still limits what an extension uses.** The broker refuses an undeclared capability, method or scope, storage stays per extension, and the network guard and frame CSP allow only `network.origins`. Grants were a second copy of the manifest and are gone.
- **Stored state, no migration.** The `extension_lifecycle_state` table keeps its columns, and the repository ignores the ones it no longer needs (`trusted`, `granted_capabilities_json`, `package_version`, `last_reloaded_at`, `sdk_range`, `sdk_compatible`). Dropping columns in SQLite means rebuilding the table, which buys nothing, and leaving them lets an older build opened on the same database keep its Trust pins. `enabled` carries over: an extension that was on stays on, and one that was off stays off until the person turns it on. That includes one that was trusted but never enabled, since an old row cannot tell that apart from an explicit Disable. An approved build that succeeded counts as built (`approved_build_plan_hash` is read as the built inputs), so nothing rebuilds after the upgrade. `reload_status = 'failed'` with `content_hash` reads as a load failure of those files. Package diagnostics that older rows copied are dropped on read. Discovery reports them fresh.
- **Install keeps nothing, update keeps the choice.** `install` deletes the lifecycle record, so a new install is on. `update` keeps it, so an extension the person turned off stays off.

