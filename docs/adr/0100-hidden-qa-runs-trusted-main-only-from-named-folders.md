---
status: accepted
---

# Hidden QA runs `trusted.main` only from folders it names

Date: 2026-12-23

Under non-disruptive automation (`OPENWAGGLE_AUTOMATION=1`, which `bun run dev:debug` always sets) OpenWaggle never runs an extension's `trusted.main` module: `activateTrustedMainExtension` throws `TrustedMainAutomationDisabledError` before it loads any code. That keeps a hidden QA app from running main-process code from whatever extension its profile finds. It also means hidden QA cannot check a Memory provider extension (ADR 0097), whose providers register only from `trusted.main`: the Memory Notebook fixture showed its providers as not running, and the only way to see them live was the visible `dev:debug:headed`, which needs the maintainer's approval for each run. The maintainer chose (Q54 = A) a narrow, explicit exception for development builds.

## Decision

- **The variable.** `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN=<absolute folder>[,<absolute folder>…]`. With `OPENWAGGLE_AUTOMATION=1`, a `trusted.main` extension activates only when it is a folder install (ADR 0096) whose recorded source is one of those folders and which runs from that folder. The recorded source is the `.installs.json` record's `source`, which discovery puts on the package as `installSource`. The listed folders, the recorded source and the package path are compared by real path (`realPathAsStored`), so a symlinked folder matches the folder it names. Every other extension keeps today's refusal, and so does every extension when the variable is unset.
- **Development builds only.** A packaged build ignores the variable: the desktop app (`app.isPackaged`), and a Host that reads the build identity outside Electron (`node-build-identity.ts`: the app archive or a standalone install). The guard reads the Host shell's `appLifecycle.isPackaged()`, so a desktop, Electron-run or standalone Host decides the same way.
- **Loud.** Each activation the variable allows is logged at warn level with the extension id and folder. A relative path and a folder that does not exist are left out with a warning, as is the whole variable in a packaged build.
- **Passing it through.** `scripts/start-electron-qa.ts` copies the variable from the caller to the app. The Session Host gets it from the app's environment like `OPENWAGGLE_AUTOMATION` itself.

## Considered Options

- **Keep the refusal and QA live providers in `dev:debug:headed`.** Rejected: every run needs the maintainer's approval and shows a window.
- **A flag that lifts the refusal for every extension.** Rejected: a hidden QA profile can find extensions nobody meant to run, and a flag would run all of them.
- **Allow by extension id.** Rejected: any package can declare any id. A folder the caller built is something the caller controls.

## Consequences

- Hidden QA of a Memory provider extension builds the fixture folder (`bun run extension:qa:install openwaggle-memory-notebook --out <folder>`), starts `bun run dev:debug` with `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1 OPENWAGGLE_AUTOMATION_TRUSTED_MAIN=<folder>`, and installs it from CDP with `window.api.installExtension({ source: '<folder>', scope: { kind: 'global' } })`.
- Code from the listed folder runs in the hidden app's main process and its Session Host with the same network guard and broker as any `trusted.main` module. The variable is a development tool; a packaged app never honours it.
- An npm, git or zip install from the same files still does not run under automation: only a global folder install from a listed folder does. A project's `.openwaggle/extensions/.installs.json` ships with its repository, so a project install never qualifies.
- The guard compares real paths, then the loader reads, hashes and stages the package from its recorded path, as it does for every `trusted.main` module. Someone who can retarget a symlink on that path between the check and the load can already edit the listed folder, so the gap gives nothing that user lacks.
