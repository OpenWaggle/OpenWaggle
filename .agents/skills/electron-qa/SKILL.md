---
name: electron-qa
description: QA testing skill for OpenWaggle's Electron app using the configured Chrome DevTools MCP servers. Use after renderer, preload, IPC, or interactive main-process changes to verify behavior in the real hidden Electron app over CDP (bun run dev:debug).
---

# Electron QA

Verify OpenWaggle in the real Electron app through Chrome DevTools Protocol.

## When To Use

- Renderer changes under `src/renderer/`.
- Preload bridge changes under `src/preload/`.
- IPC changes under `src/main/ipc/`.
- Composer, chat, settings, sidebar, command palette, or other interactive UI changes.
- Visual or interaction regressions reported by users.

## Prerequisites

Start the app with CDP enabled. An agent starts it in the background and reads its log:

```bash
nohup bun run dev:debug > "$TMPDIR/qa-app.log" 2>&1 &
```

Never run it in the foreground of a tool call: a tool call that times out kills the launcher. This command is non-disruptive and keeps the Electron window hidden. Never run `bun run dev:debug:headed` unless the maintainer explicitly approves that exact run.

The launcher takes the first free CDP port of 9223, 9224 and 9225, so three hidden apps can run on one machine, from one checkout or from several. When the app is ready it prints where it is and how to drive and stop it:

```text
[electron-qa] ready: http://127.0.0.1:9224
[electron-qa] mcp server: electron-devtools-2
[electron-qa] screenshots: /var/folders/.../openwaggle-qa-evidence-LomGAT
[electron-qa] stop: bun run dev:debug:stop 9224
[electron-qa] stops itself after 30 minutes (OPENWAGGLE_QA_MAX_MINUTES)
```

- Drive the app only through the MCP server that line names. `.mcp.json` points `electron-devtools` at 9223, `electron-devtools-2` at 9224 and `electron-devtools-3` at 9225, so another server drives another run's app. `scripts/__tests__/electron-qa-slot.unit.test.ts` fails if the file and the pool disagree.
- With all three ports taken, the launcher exits with `No hidden Electron QA port is free` and names what holds each. Wait for a run to finish. Never stop an app you did not start.
- Launchers started together in one checkout start one after another (`[electron-qa] waiting for another hidden QA app in this checkout to finish starting`), because `electron-vite dev` empties and rebuilds the checkout's `out/` directory. An app that is already running there can still fail to load a lazy module during the few seconds a later start rebuilds `out/`.
- `OPENWAGGLE_QA_CDP_PORT=<port>` asks for one exact port instead of the pool. A port outside the pool has no DevTools MCP server.
- Each app is an Electron app, a Session Host and a dev server: about 650 MB once idle and about 2 GB while it starts (measured on macOS, December 2026).

Stop the app when you are done, and check the command's exit code:

```bash
bun run dev:debug:stop 9224     # the app on one port
bun run dev:debug:stop --all    # every hidden app started from this checkout
```

It exits 0 only when the app's lease is gone and nothing listens on the port, or another launcher has taken the port since. `--all` also stops the apps of other Sessions that share this checkout, so a Worker stops only its own port. It asks the launcher with a file in its lease directory and never signals a PID, so a lease left by a reboot or a killed launcher, whose PID is another process by now, is removed without touching that process; this takes about 15 seconds. Three things stop an app nobody stopped:

- **A time limit.** A launcher started without a terminal, as an agent's shell starts it, stops itself after 30 minutes. `OPENWAGGLE_QA_MAX_MINUTES=90` changes the limit and `0` removes it. A launcher started from a terminal has no limit unless the variable sets one.
- **Its starter going away.** The launcher shuts down when the process that started it is gone, and on `SIGHUP` when its terminal closes.
- **A watchdog.** The launcher starts `scripts/electron-qa-watchdog.ts` in its own process group. When the launcher dies without running its shutdown, for example on `SIGKILL` of its process group, the watchdog stops the Electron app and its Session Host, removes the profile and the lease, and writes `qa-watchdog.log` beside the screenshots.

Every QA run, and every other start of the built app, Session Host, or `openwaggle` CLI, sets `HOME`, `PI_CODING_AGENT_DIR`, and `OPENWAGGLE_USER_DATA_DIR` to scratch directories and launches Electron with `--use-mock-keychain`; overriding userData alone still migrates the real `~/.openwaggle` and `~/.pi/agent` files and reaches the real keychain. `bun run dev:debug` does all of this itself: `HOME` and the Pi agent directory live in its ephemeral profile (`<profile>/qa-home`), and it adds `--password-store=basic` on Linux. The QA app therefore has none of your Pi sign-ins, `~/.gitconfig`, `gh` sign-ins, or SSH keys; use a fixture provider (below) instead of a real one. Any other launcher starts from `buildSafeElectronEnvironment`, whose overrides win over the inherited `HOME`, and which forwards a caller's scratch `PI_CODING_AGENT_DIR`. The Playwright launcher (`launchOpenWaggleElectron`, used by website screenshot capture and the packaged smoke) always sets a scratch `HOME` and Pi agent directory (default `<userData>/home`) and `--use-mock-keychain` itself.

Automation starts no MCP server that a project MCP file (`.mcp.json`, `.pi/mcp.json`, `.openwaggle/mcp.json`) defines: this repository's `.mcp.json` would run `npx -y chrome-devtools-mcp@latest` against the QA app's own CDP port. Settings still lists those servers, and a Run or connection check reports that automation left them out. To QA project MCP servers, start the app with `OPENWAGGLE_AUTOMATION_PROJECT_MCP=1 bun run dev:debug`.

Automation does not download the voice model in the background, so a QA run does not fetch about 294 MB from Hugging Face into its throwaway profile. To QA that download (#464), start the app with `OPENWAGGLE_AUTOMATION_VOICE_MODEL=1 bun run dev:debug`. Without it, the model downloads only when the composer's microphone is pressed.

Stopping `bun run dev:debug` (`bun run dev:debug:stop`, Ctrl-C, `SIGTERM`, `SIGHUP`, or the app exiting) also stops the app's detached Session Host: the launcher stops it through the update stop and removes the profile only after the Host's process has exited. A Session Host process (`out/main/host-boot.js`, which loads `host-main.js`, run by Electron as Node; on an AppImage, from the Host's own mount) that outlives the launcher is a bug.

The managed hidden profile selects the current worktree but contains no fabricated sessions. Seed only the deterministic fixture required by the feature under test.

Automation disables executable Pi extensions, which also hides OpenWaggle's first-party tools (such as `hive`) from the model. To QA those tools, start the app with `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1 bun run dev:debug`.

Automation also never runs an OpenWaggle extension's `trusted.main` module (`TrustedMainAutomationDisabledError`). To QA one, such as a Memory provider extension, build it into a folder, start the app with `OPENWAGGLE_AUTOMATION_TRUSTED_MAIN=<absolute folder>[,<absolute folder>…] bun run dev:debug`, and install that folder from CDP with `window.api.installExtension({ source: '<folder>', scope: { kind: 'global' } })`. Only a folder install from a listed folder runs, compared by real path; each one logs a warning naming the extension and folder. Relative and missing folders are left out with a warning, and a packaged build ignores the variable (ADR 0102). The launcher passes it to the app, and the app to its Session Host. The Memory Notebook recipe is in `fixtures/extensions/openwaggle-memory-notebook/README.md`.

To give a QA run a fixture Pi extension, such as a faux provider or a virtual model, name its files in `OPENWAGGLE_AUTOMATION_PI_EXTENSIONS` (separated by the platform path delimiter, `:` on macOS and Linux), for example `OPENWAGGLE_AUTOMATION_PI_EXTENSIONS=$TMPDIR/qa-ext/qa-router.js bun run dev:debug`. Automation loads those files and no other discovered extensions, in a project's catalog and in the app-wide one a Chat reads. The variable is ignored outside automation (`OPENWAGGLE_AUTOMATION=1`), so it cannot load code into a normal app. Pi caches the extension module, so restart the QA app after editing a fixture. Keep fixtures outside the repository, for example in the session scratch directory.

A fake model for such a fixture is `fauxProvider` from `@earendil-works/pi-ai`, registered with `pi.registerProvider(faux.provider)`. Its scripted responses must find the user's prompt by content, not as the last user message: the Host adds its Run identity message after the prompt. Select the model under **Settings > Connections > Available Models** and set **Session titles** to **Off** first, or the background title request consumes a scripted response. A first send on the current checkout runs the launch step that fast-forward pulls the branch from its upstream (`session-branch-freshness.ts`), so QA on a branch that tracks a remote picks up its new commits.

On macOS the launcher's profile lives under `/var/folders/…`, a symlink to `/private/var/…`, so a `new-worktree` Session in a QA project there fails with "Session authority root changed after it was granted"; start the app with `OPENWAGGLE_HOST_TMPDIR=$(realpath "$OPENWAGGLE_HOST_TMPDIR")` and give `hive launch` the resolved project path (`/private/tmp/…`, not `/tmp/…`). A target project needs one Session before `launch` accepts it.

Verify CDP is reachable on the port the launcher printed:

```bash
curl -s http://127.0.0.1:9224/json/version
```

## Minimum QA Checklist

1. `list_pages`: verify the Electron page is visible.
2. `evaluate_script`: confirm `window.api` exists and the user agent includes Electron.
3. `take_snapshot`: inspect the accessible structure and obtain UIDs.
4. `take_screenshot`: capture the current visual state.
5. Interact with the changed feature using `click`, `type_text`, `fill`, and `press_key`.
6. `list_console_messages` filtered to errors: verify no unexpected console errors.
7. Capture at least one representative final-state screenshot, plus additional states needed to prove the interaction.
8. Inspect captured screenshots against every item of the visual polish checklist (`docs/agents/design.md#visual-polish-checklist`): tokens & spacing, edge clearance, aligned baselines, light & dark, narrow & wide, no clipped text, and states (empty, loading, error). State each item against the screenshots in the QA report.
9. Save QA evidence in `$OPENWAGGLE_EVIDENCE_DIR` when it is set (an OpenWaggle agent shell; it survives archiving, so a Queen can render a Worker's screenshots), otherwise under a run-specific directory in the OS temporary directory, never inside the repository. Intentional visual-regression baselines are separate test assets and do not count as QA evidence.
10. Render every evidence screenshot in the final user response using its absolute path.
11. Report the result with pass/fail rows and any gaps.

## Useful Evaluation

```js
() => ({
  hasApi: !!window.api,
  isElectron: navigator.userAgent.includes('Electron'),
  href: window.location.href,
})
```

## Feature Recipes

Composer:

- Click the contenteditable composer.
- Type normal text and submit.
- Type `/` for command behavior when relevant.
- Type `@` for mention behavior when relevant.
- Attach files with paths: Playwright `setInputFiles` over `connectOverCDP` sends contents without a path, and the preload skips a pathless file unless it is an image; CDP `DOM.setFileInputFiles` on the file input, or `Input.dispatchDragEvent` (`dragEnter`, `dragOver`, `drop` with `data.files`) on the drop zone, attaches by path.
- Use `Shift+Enter` for newline behavior.
- Check that failed preload/API availability degrades visibly instead of crashing the composer.

Navigation:

- Use snapshot UIDs to select sidebar/header controls.
- Verify the route and visible panel changed.
- For hash routes, navigate to `http://localhost:5173/#/<route>` in dev-mode browser contexts.

IPC/preload:

- Evaluate `Object.keys(window.api)` for bridge availability.
- Exercise the specific method through UI when possible.
- Use direct evaluation only for narrow diagnostics.

## Reporting Template

```markdown
| Check | Result | Notes |
|---|---|---|
| Electron page reachable | Pass/Fail | |
| window.api available | Pass/Fail | |
| Feature interaction | Pass/Fail | |
| Screenshot/snapshot reviewed | Pass/Fail | |
| Console errors checked | Pass/Fail | |
| Tokens & spacing | Pass/Fail | padding and spacing from design tokens |
| Edge clearance | Pass/Fail | nothing touching a container edge |
| Aligned baselines | Pass/Fail | inline text, icons and controls aligned |
| Light & dark | Pass/Fail | inspected in Light and Dark |
| Narrow & wide | Pass/Fail | inspected at narrow and wide widths |
| No clipped text | Pass/Fail | no clipped or overflowing text |
| States | Pass/Fail/N/A | empty, loading and error states consistent |
```

After the table, render the evidence images. A path alone is not sufficient.

If hidden screenshot capture fails, report QA as incomplete and ask the maintainer for exact-run approval before using headed QA. Never treat screenshot failure as implicit headed permission.

## Troubleshooting

- Empty pages list: the app is not running, or you are using the MCP server of another port. Use the server the `ready` lines name.
- `No hidden Electron QA port is free`: three hidden apps run already, and the message names what holds each port. Wait for one to finish. Stop only an app you started, by its port; `bun run dev:debug:stop --all` is for the maintainer, or a parent that knows no other Session runs QA in this checkout.
- `window.api` missing: connected to a non-Electron browser page or preload failed.
- Stale UIDs: take a fresh snapshot after navigation or re-render.
- Dev mode does not prove packaged behavior. Use packaged QA for packaged-only bugs.
