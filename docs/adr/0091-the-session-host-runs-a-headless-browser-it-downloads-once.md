---
status: accepted
---

# The Session Host runs a headless browser it downloads once

Date: 2026-12-15

ADR 0079 makes the Session Host a program a server can run, and ADR 0080 lets people reach it with no desktop app open. The agent's browser tools (`preview_open`, `preview_snapshot` and the rest) drove the Browser preview tabs in the desktop app's window. A Host with no app connected refused every one of them with "An attached OpenWaggle desktop is required". This ADR records how a Host with no app connected runs the agent's browser tools itself, which browser it runs, and how a Linux server is prepared for it.

## Decision

- **No app connected: a headless browser the Host owns.** Each browser tool call asks the desktop broker whether an app holds a ready desktop lease (`DesktopServiceBroker.desktopAttached`). While one does, the call goes to the app's Browser preview as before, so the person sees the tab and can take it over. Otherwise it goes to a headless Chrome the Host launches through playwright-core, which the main process already loads for the Browser preview's locators. The decision is made per call, so a Run keeps working when an app connects or leaves; each browser keeps its own tabs. Nobody sees a headless tab: `preview_status` reports `visible: false`, and recording is refused with a sentence that names the desktop app. Each Session gets its own browser context, so Sessions share no cookies or storage. The browser launches on first use and closes after ten idle minutes. The **Agent browser access** setting covers it as it covers the app's browser.
- **The browser is Chrome Headless Shell, pinned by playwright-core, downloaded once.** The Host runs playwright-core's own installer (`cli.js install chromium-headless-shell`) with `PLAYWRIGHT_BROWSERS_PATH` set to a folder it owns, `<Host state root>/host-browser/browsers`. So the build is the one the installed playwright-core release pins (playwright-core 1.65.1 pins Chrome Headless Shell 159.0.8154.6), its download host, checksums and retries are Playwright's, and no dependency is added. A Chrome or Chromium installed on the machine is never used, even when it is there. The folder is behind the `HostBrowserDirectory` port, so the standalone Host binds its own state root (ADR 0090).
- **The download happens once, in the Host, and is never used half-written.** The first browser call starts the download in the Host's scope, not the call's, so a cancelled Run does not cut it short, and every call meanwhile waits on the same download. A call waits up to 40 seconds and then answers that the Host is still downloading, with its progress, so the agent tries again; the tool's row shows the same sentence while it waits. Playwright writes `INSTALLATION_COMPLETE` into the browser folder last. A folder without it is removed before a download starts and after one fails, together with the download's temporary folder, so the next call downloads it again from the start. A download that takes longer than 15 minutes is stopped and fails the same way.
- **The sandbox stays on; the Host refuses root.** Chrome runs with its sandbox. Chrome cannot start its sandbox as root (crbug.com/638180), so a Host running as root refuses to launch the browser and says to run OpenWaggle as a regular user. Where the sandbox cannot run at all, as in some containers, `OPENWAGGLE_HOST_BROWSER_SANDBOX=0` in the Host's environment turns it off, root included. The variable is documented in the environment variables reference.
- **No process pays for it at startup.** The headless browser, its download and `openwaggle browser setup` are built into `host-browser-module.js`, a file of its own beside the main bundle, with the mechanism the Workspace handoff and ADR 0077's web search use (`scripts/vite/host-browser-lazy-module.ts`). The main bundle loads it on the first browser call with no app connected, or when `openwaggle browser` runs, and hands it its own copies of the modules both use (the browser preview port with its refused-action error and notices service, the logger, Effect), so the file holds no second copy of them; `check:main-bundle` and an integration test check that. The main bundle keeps only the routing, the directory port and the loader. A call whose module cannot load answers that the browser could not start, and the next call loads it again.
- **A Run with no one to approve uses the Session's access mode.** Each browser action asks for approval, as in the app. A Run with no approver to ask (Pi's `hasUI` is false) runs the action when the Session's access mode is YOLO (Full Access), read at the call as every authorization request reads it (`resolveEffectiveAuthorizationMode`), and otherwise refuses it with a sentence that says the Session uses Ask for Approval and has no one to approve it.
- **`openwaggle browser setup` prepares a Linux host.** On Ubuntu 23.10 and later, `kernel.apparmor_restrict_unprivileged_userns` blocks Chrome's sandbox unless an AppArmor profile allows user namespaces for the executable. Setup writes `/etc/apparmor.d/openwaggle-chrome-headless-shell` (Ubuntu's own Chrome profile: `flags=(unconfined)` and `userns`, for the headless shell under any Host browser folder) and loads it with `apparmor_parser`. It installs the libraries the browser loads and fontconfig with a font through apt-get, choosing the `t64` package name where the release has one. On a host without apt it names what is missing. A person runs it as their regular user, and each step that needs root runs through sudo, so the Electron CLI never runs as root. `--dry-run` reports what it would do. Off Linux it has nothing to do. A failed launch names setup when Chrome's output shows a blocked sandbox or a missing library.

## Why a pinned download rather than the installed Chrome

The automation layer is playwright-core's, and playwright-core is tested against the build it pins; a person's Chrome updates on its own schedule and can be any version or channel, or absent. A server rarely has Chrome at all, and installing one through a package manager is a step OpenWaggle cannot take for the person. A pinned build behaves the same on every Host, a bug report names one version, and the AppArmor profile can name its path. The cost is about 100 MB on disk and a first download.

## Other designs

Orca (stablyai/orca) keeps its browser inside Electron: `orca serve`, the whole Electron app run as a server, opens each page in a hidden offscreen `BrowserWindow` (`src/main/browser/backends/offscreen-browser-backend.ts`) that its bundled `agent-browser` CLI drives over CDP, and on a headless Linux host that needs an Xvfb display, since Electron's own `--headless` crashes. Its Node-only server, `orcad`, has no browser panes at all. T3 Code's server (`apps/server/src/preview/PreviewBrowserHost.ts` and `apps/server/src/cli/browser.ts`, MIT) runs a headless Chrome Headless Shell it downloads into `~/.t3/tools/chrome-headless-shell`, refuses to sandbox as root, has `T3CODE_SERVER_BROWSER_SANDBOX=0`, and ships `t3 browser setup`, which loads an AppArmor profile and installs libraries and fonts, run with sudo. OpenWaggle's Host is moving off Electron (ADR 0090), so Orca's design would tie the browser to the runtime it is leaving and add Xvfb to every server. OpenWaggle follows T3 Code's design and its setup command, with two changes: the download goes through playwright-core's installer and pin rather than a downloader of its own, and setup runs as the regular user and calls sudo for each root step, because the CLI is the Electron binary, which will not start as root without `--no-sandbox`.

## Considered Options

- **Fail browser tools without an app, as before.** Rejected: a Host on a server is the case ADR 0079 exists for, and an agent there can do nothing with a web app it is building.
- **Use the installed Chrome through `channel: 'chrome'`.** Rejected, see above.
- **Download at Host start or at install.** Rejected: most Hosts never use the browser, and a server install should not fetch 100 MB it may never need.
- **Bundle the browser in the app.** Rejected: it adds about 100 MB per platform to every download for a feature most desktop users reach through the app's own browser.
- **Run Chrome without a sandbox by default on Linux.** Rejected: the agent opens pages it does not control, so the sandbox stays on unless a person turns it off.

## Consequences

- A Host's first browser call with no app connected downloads about 100 MB (the headless shell and Playwright's FFmpeg), and the agent is told so. Upgrading playwright-core changes the pinned build, so the next first call downloads the new one; the old folder stays until removed.
- A headless tab is invisible. A Run that started on the Host's browser does not move its tab to the app when the app connects; the next `preview_open` opens one in the app.
- The Linux sandbox needs `openwaggle browser setup` once per host on Ubuntu 23.10 and later. Under the standalone Host (ADR 0090) the CLI may run on Node, and setup keeps working the same way.

## Follow-ups

This change merges after ADR 0089's and ADR 0090's (PR 2a and PR 2b). Three bindings still assume the desktop app's Electron Host, and this work rebinds them for the standalone Host once ADR 0090's lands:

- `HostBrowserDirectoryLive` takes the Host state root from `desktop-shell/app-paths` (Electron's `userData`); the standalone Host binds `HostBrowserDirectory` to its own state root.
- The installer runs playwright-core's CLI with `childScriptRuntime` (Electron as Node) in `host-browser-install-live.ts`; on Node the Host runs it with its own `process.execPath`.
- `openwaggle browser` starts after `appLifecycle.whenReady()` (`browser-cli-entry.ts`). On a Linux server with no display the Electron CLI may not start, so it moves to the standalone CLI entry.

Whether the installer works from a packaged build, running Electron as Node on `app.asar.unpacked/node_modules/playwright-core/cli.js`, is to be checked in packaged QA.
