# Dependencies

Every dependency and catalog entry in the root, `packages/*`, `tools/*` and `website` manifests is an exact version (docs/dependency-updates.md). This file has one line for each pin that is not npm's `latest` release, and for each pin that something holds where it is: a patch, an override, a check, or a known break in a newer release. `docs/dependency-updates.md` says when and how to move them.

Each line reads ``- `name@version`. Held: why it stays. Unblocked by: what lets it move.`` One line covers every manifest that pins the package at that version.

- Add the line in the commit that pins a version behind `latest`, or that patches, overrides or checks a pinned package. `bun run check:dependency-pins` fails a new or changed pin behind `latest` that has no line.
- When a pin moves, change its version in the same commit, and delete the line once the pin is `latest` and nothing else holds it. The check fails a line whose version no manifest pins, and a line for a package no manifest pins.

## Held by a check, a patch, an override or a migration

- `@aws-sdk/credential-provider-node@3.972.98`. Held: the root `overrides` pin it under `@earendil-works/pi-ai` to the version pi-ai's Bedrock client resolves, so one copy is installed (.agents/memory/pi-runtime.md), and `3.972.99` came out on 2026-11-24, so the seven-day `minimumReleaseAge` refuses it until 2026-12-01. Unblocked by: the next Pi release, moving the override to what its Bedrock client resolves.
- `@earendil-works/pi-agent-core@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md).
- `@earendil-works/pi-ai@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md), re-porting `patches/@earendil-works__pi-ai@1.7.0.patch` first.
- `@earendil-works/pi-codemode@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md).
- `@earendil-works/pi-coding-agent@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md), re-porting `patches/@earendil-works__pi-coding-agent@1.7.0.patch` first.
- `@earendil-works/pi-mcp@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md).
- `@earendil-works/pi-telemetry@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md).
- `@earendil-works/pi-tui@1.7.0`. Held: the matched Pi release in the `pi-runtime` catalog, checked by `check:pi-runtime`. Unblocked by: the next Pi release (docs/pi-runtime-upgrades.md).
- `@huggingface/transformers@4.3.2`. Held: the root override pins its `onnxruntime-node` to `1.23.2`, because `1.24` and later ship no darwin x64 binary and Intel Macs would lose semantic search and voice input. Unblocked by: an `onnxruntime-node` release with a darwin x64 binary, then dropping the override.
- `@img/sharp-darwin-arm64@0.35.5`. Held: the prebuilt binary for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-darwin-x64@0.35.5`. Held: the prebuilt binary for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-libvips-darwin-arm64@1.3.4`. Held: the libvips build for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-libvips-darwin-x64@1.3.4`. Held: the libvips build for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-libvips-linux-x64@1.3.4`. Held: the libvips build for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-linux-x64@0.35.5`. Held: the prebuilt binary for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@img/sharp-win32-x64@0.35.5`. Held: the prebuilt binary for `sharp` `0.35.5`. Unblocked by: moving `sharp`.
- `@modelcontextprotocol/conformance@0.2.0-alpha.12`. Held: a prerelease newer than the `latest` tag (`0.1.16`); moving to `latest` would be a downgrade. Unblocked by: a stable release newer than this prerelease.
- `@openwaggle/web-access@github:OpenWaggle/web-access#501867853461eb587a5c24311dedcbba7c406f56`. Held: OpenWaggle's fork of `pi-web-access` (ADR 0077), installed from the `openwaggle` branch at this commit because it is not published to npm; it has no npm provenance, so its integrity is this SHA plus the `bun.lock` hash (docs/dependency-updates.md#github-commit-pins). Unblocked by: a new commit on the fork's `openwaggle` branch, such as an upstream merge, moving the SHA here and in `package.json`.
- `@oven/bun-darwin-aarch64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-darwin-x64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-linux-aarch64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-linux-aarch64-musl@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-linux-x64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-linux-x64-musl@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-windows-aarch64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@oven/bun-windows-x64@1.4.5-canary.20261120.1`. Held: `bun lint` exists only in Bun canaries, so `scripts/lint.ts` runs this one. Unblocked by: a newer canary at least 7 days old, moving every `tools/bun-lint` pin together.
- `@silvia-odwyer/photon-node@0.3.4`. Held: the version Pi depends on; Pi reads its wasm from the installed package, and `check:pi-runtime` fails on drift. Unblocked by: the Pi release that moves it (docs/pi-runtime-upgrades.md).
- `@smithy/node-http-handler@4.14.2`. Held: the root `overrides` pin it under `@earendil-works/pi-ai` to the version pi-ai's Bedrock client resolves, so one copy is installed and the Bedrock patch's `isEventStream` option exists (.agents/memory/pi-runtime.md). Unblocked by: the next Pi release, moving the override to what its Bedrock client resolves.
- `@tanstack/react-hotkeys@0.34.0`. Held: the root `overrides` pin the same version, and `0.34.1` came out on 2026-12-07, so the seven-day `minimumReleaseAge` refuses it until 2026-12-14. `useStableHotkey` and `useEscapeHotkey` re-create the 0.10 focus and Escape rules on top of it (.agents/memory/renderer.md). Unblocked by: that date, changing the override with it and re-running the hotkey component tests.
- `@tanstack/react-query@5.108.6`. Held: the root `overrides` pin it and `@tanstack/query-core` to this version, and `5.108.7` came out on 2026-12-08, so the seven-day `minimumReleaseAge` refuses it until 2026-12-15. From 5.102 `queryClient.query()` applies `select` (.agents/memory/tooling.md). Unblocked by: that date, moving all three together.
- `@tanstack/query-core@5.108.6`. Held: the root `overrides` pin it to match `@tanstack/react-query`, and `5.108.7` came out on 2026-12-08, so the seven-day `minimumReleaseAge` refuses it until 2026-12-15. Unblocked by: moving `@tanstack/react-query`.
- `@tanstack/react-router@1.171.0`. Held: the root `overrides` pin `router-core`, `history`, `router-generator` and `router-utils` to match; an older `router-core` fails at runtime (.agents/memory/tooling.md). Unblocked by: the next monthly batch, moving them in lockstep.
- `@tanstack/router-generator@1.169.1`. Held: the root `overrides` pin it to match `@tanstack/react-router`. Unblocked by: moving `@tanstack/react-router`.
- `@tanstack/router-plugin@1.170.1`. Held: the root `overrides` pin the same version. Unblocked by: moving `@tanstack/react-router`.
- `@types/node@24.19.2`. Held: types for Node 24, the `engines` range; `latest` is Node 26. Unblocked by: moving the `engines` range to a newer Node.
- `@xterm/xterm@6.1.0-beta.338`. Held: xterm 6.0 stable lacks Kitty keyboard-protocol negotiation (ADR 0030). Unblocked by: a stable release with the protocol, after the protocol tests and Electron performance and IME QA pass.
- `babel-plugin-react-compiler@1.0.0`. Held: patched for Babel 8 `AssignmentPattern` bailouts (`patches/babel-plugin-react-compiler@1.0.0.patch`); `react-compiler-coverage.unit.test.ts` catches a regression. Unblocked by: re-porting the patch.
- `better-sqlite3@13.2.0`. Held: a native module, and the one SQLite build in the Host process (docs/system-architecture.md#one-sqlite-library). Unblocked by: the next monthly batch.
- `electron@45.6.1`. Held: it sets the ABI of the native modules: an update needs `prepare:native:node`, `prepare:native:electron` and a packaged smoke (docs/dependency-updates.md), and `45.6.2` came out on 2026-12-08 (`45.7.0` on 2026-12-09), so the seven-day `minimumReleaseAge` refuses it until 2026-12-15. Electron 45 needs macOS 13, the `launchVersion` in `scripts/supported-platform-floor.ts`. Unblocked by: that date, with those three runs.
- `electron-builder@26.18.0`. Held: `dmg-builder` `26.18.0` is patched (`patches/dmg-builder@26.18.0.patch`), and the lockfile resolves its `node-abi` to `4.43.0`, the first that knows Electron 45's ABI. Unblocked by: re-creating the patch.
- `glob@14.0.6`. Held: the root `overrides` pin it under `@sentry/bundler-plugins`, whose 11.10 takes `glob@^13` (GHSA-3g3m-2fjr-6pw4, fixed in 14.0.2; docs/dependency-updates.md). Unblocked by: `@sentry/bundler-plugins` 11.20, which depends on `glob@^14`, passing the seven-day `minimumReleaseAge`, then dropping the override.
- `hono@4.13.19`. Held: the root `overrides` pin every copy, which the MCP SDKs' HTTP transports use, and `4.13.20` came out on 2026-11-22, so the seven-day `minimumReleaseAge` refuses it until 2026-11-29. Unblocked by: that date, in the next monthly batch.
- `node-pty@1.1.0`. Held: a native module, patched (`patches/node-pty@1.1.0.patch`). Unblocked by: re-porting the patch.
- `oxc-parser@0.148.0`. Held: the version `react-doctor` `0.9.23` already installs, so the lint rule tests add no package. Unblocked by: moving `react-doctor`.
- `quickjs-wasi@3.6.2`. Held: the version Pi depends on; Pi reads its wasm from the installed package, and `check:pi-runtime` fails on drift. Unblocked by: the Pi release that moves it (docs/pi-runtime-upgrades.md).
- `sharp@0.35.5`. Held: a native module; the root `overrides` pin the same version. Unblocked by: the next monthly batch, with the `@img/sharp-*` binaries.
- `shiki@4.6.0`. Held: the root `overrides` pin `shiki` under `@pierre/diffs` and `@pierre/theming` to this version. Unblocked by: the next monthly batch, moving all three together.
- `release-please@17.6.1`. Held: the release-please runtime `googleapis/release-please-action` v5 (`0b6b3fc`) bundles; `package-release-validator` fails a root pin that differs (`scripts/release-please-contract.ts`), so the local preflight matches what CI runs. Unblocked by: an action release that bundles a newer release-please, moving the contract with it.
- `jsdom@31.0.1`. Held: patched (`patches/jsdom@31.0.1.patch`) so its animation-frame and focus-fixup loop keeps Node's own timers; a fake `setInterval` or the reused-worker reset otherwise strands it and later frame callbacks never run (.agents/memory/testing.md, `reused-worker-isolation.integration.test.ts`). Unblocked by: re-porting the patch, or a jsdom release that schedules that loop on timers it captured.
- `tesseract.js@7.0.0`. Held: the attachment parser's OCR worker entry (`src/main/utils/ocr-tesseract-worker.ts`) stands in for tesseract.js's own Node worker, whose core loader cannot load the LSTM-only cores packaging ships (#497), and `ocr-tesseract-worker.unit.test.ts` fails when tesseract.js or tesseract.js-core moves from the releases the entry was checked against. Unblocked by: re-checking the entry against the new release's `src/worker-script` and core names, or dropping it once tesseract.js's loader loads the LSTM-only cores.
- `typebox@1.3.27`. Held: the `typebox` `pi-coding-agent` depends on, the copy Pi gives extensions; `check:pi-runtime` checks it. Unblocked by: the Pi release that moves it (docs/pi-runtime-upgrades.md).
- `vite@8.4.1`. Held: the root override pins `vite` under `electron-vite` to this version, and `8.4.2` came out on 2026-12-08, so the seven-day `minimumReleaseAge` refuses it until 2026-12-15. Unblocked by: that date, changing the override with it.

## Waiting for the monthly batch

- `@babel/core@8.1.3`. Held: `8.1.4` came out on 2026-11-27, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-04. Unblocked by: that date.
- `@headless-tree/core@1.8.0`. Held: `1.8.1` came out on 2026-11-24, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-01. Unblocked by: that date.
- `@headless-tree/react@1.8.0`. Held: `1.8.1` came out on 2026-11-24, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-01. Unblocked by: that date.
- `@lobehub/icons-static-svg@1.104.0`. Held: `1.106.0` came out on 2026-11-23, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-11-30. Unblocked by: that date.
- `@oxlint/plugins@1.94.0`. Held: `1.95.0` came out on 2026-11-23, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-11-30. Unblocked by: that date.
- `@pierre/diffs@1.6.4`. Held: `1.7.2` came out on 2026-11-26, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-03. Unblocked by: that date.
- `@rolldown/plugin-babel@0.3.1`. Held: `0.3.2` came out on 2026-11-27, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-04. Unblocked by: that date.
- `@sentry/core@11.10.0`. Held: `11.20.0` came out on 2026-11-27, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-04. Unblocked by: that date.
- `@sentry/electron@8.4.0`. Held: `8.5.0` came out on 2026-11-26, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-03. Unblocked by: that date.
- `@tanstack/eslint-plugin-query@5.108.6`. Held: `5.108.7` came out on 2026-12-08, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-15. Unblocked by: that date.
- `editorconfig@4.0.1`. Held: `4.0.2` came out on 2026-11-29, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-06. Unblocked by: that date.
- `fallow@3.45.0`. Held: `3.50.0` came out on 2026-11-27, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-04. Unblocked by: that date.
- `ignore@7.0.16`. Held: `7.0.17` came out on 2026-11-25, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-02. Unblocked by: that date.
- `lucide@1.77.0`. Held: `1.83.0` came out on 2026-11-28, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-05. Unblocked by: that date.
- `lucide-react@1.77.0`. Held: `1.83.0` came out on 2026-11-28, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-05. Unblocked by: that date.
- `oxfmt@0.79.0`. Held: `0.80.0` came out on 2026-11-23, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-11-30. Unblocked by: that date.
- `oxlint@1.94.0`. Held: `1.95.0` came out on 2026-11-23, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-11-30. Unblocked by: that date.
- `oxlint-tsgolint@7.0.2008`. Held: `7.0.2009` came out on 2026-11-26, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-03. Unblocked by: that date.
- `undici@8.12.4`. Held: Pi 1.7.0 (as 1.6.0 did) pins it exactly for `pi-coding-agent`, and the root pin must match so `openai`'s optional `undici` peer resolves to one copy; at 8.10.2 the lockfile installed two `@earendil-works/pi-ai` copies and `tsc` failed with TS2883. Unblocked by: the next monthly batch, once `undici` 8.13 is seven days old and a Pi release moves with it.
- `unpdf@3.0.0`. Held: `3.1.0` came out on 2026-12-12, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-19. Unblocked by: that date.
- `ws@8.23.1`. Held: `8.23.2` came out on 2026-12-09, and the seven-day `minimumReleaseAge` in `bunfig.toml` refuses it until 2026-12-16. Unblocked by: that date.
