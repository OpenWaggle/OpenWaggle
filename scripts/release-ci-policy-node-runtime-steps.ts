/**
 * The exact Node.js setup and Node.js runtime steps of the CI test jobs, which the release CI
 * policy compares byte-for-byte with `.github/workflows/ci.yml` (see release-ci-policy-steps.ts).
 */
export const ACTION_SETUP_NODE = 'actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6'

/*
 * Node still runs Electron's tooling and the test tiers; Bun's own cache replaces setup-node's.
 * Jobs run on Node.js 24.23.0, the Node of Electron 45.7.0, which runs the desktop app and the
 * Session Host it starts. Until the app moves to Electron 46, whose Node is 26, only the Host's
 * own tests and its smoke run on Node.js 26 as well, in Unit Tests (ADR 0090).
 */
const nodeSetupStep = (version: string) => `      - uses: ${ACTION_SETUP_NODE}
        with:
          node-version: ${version}
          package-manager-cache: false`
export const NODE_SETUP_STEP = nodeSetupStep('24.23.0')
export const NODE_26_SETUP_STEP = nodeSetupStep('26.15.0')

/*
 * Every tier runs on Bun (ADR 0064), but the main process, shared code and packages ship on
 * Electron's Node.js, where the trusted main network guard and the fs and child_process paths
 * behave differently. This step runs their unit tests again on the job's Node.js 24.
 */
const NODE_RUNTIME_UNIT_STEP = `      - name: Unit tests of shipped Node.js code on Node.js
        run: bun run test:node-runtime:raw`

/*
 * The Session Host's own tests (scripts/host-node-26-tests.ts lists them) on Node.js 26, whose
 * native module ABI differs from 24's, so the natives are built again first.
 */
const HOST_NODE_26_TESTS_STEP = `      - name: Session Host's tests on Node.js 26
        run: bun run prepare:native:node && bun scripts/host-node-26-tests.ts`

/*
 * The Session Host's Node entry (out/main/host-boot.js, which loads host-main.js) must start,
 * answer its probe, stop with code 0 on SIGTERM and leave a compile cache. Unit Tests builds it
 * once and runs it on each Node.js line.
 */
const HOST_NODE_SMOKE_STEP = `      - name: Session Host's Node entry on Node.js
        run: bunx electron-vite build --logLevel warn && bun scripts/host-node-smoke.ts "$(command -v node)"`
/* The desktop app starts its Host as the installed Electron run as Node, so the entry runs so too. */
const ELECTRON_AS_NODE_HOST_SMOKE_STEP = `      - name: Session Host's Node entry on Electron as Node.js
        run: bun scripts/host-node-smoke.ts --electron-as-node`
const NODE_26_HOST_NODE_SMOKE_STEP = `      - name: Session Host's Node entry on Node.js 26
        run: bun scripts/host-node-smoke.ts "$(command -v node)"`
/*
 * The standalone build's openwaggle (ADR 0095, out/main/cli-boot.js) on the Node.js 26 a server
 * install ships: its commands, a Host they start on demand, and host run until SIGTERM.
 */
const NODE_26_STANDALONE_CLI_SMOKE_STEP = `      - name: Standalone openwaggle on Node.js 26
        run: bun scripts/standalone-cli-smoke.ts "$(command -v node)"`
/*
 * The standalone Linux x64 Host tarball (ADR 0095): built against bundled Node 26.15.0 on
 * Ubuntu 22.04, verified against the glibc 2.35 native platform floor, and smoked in an isolated
 * PATH with no system Node or Electron. CI builds a dev bundle (no OPENWAGGLE_RELEASE_CHANNEL), so
 * the smoke expects the dev Build channel's state root; release.yml and nightly.yml expect theirs.
 */
const STANDALONE_HOST_TARBALL_BUILD_STEP = `      - name: Standalone Linux x64 Host tarball
        run: bun run docs:generate && bun scripts/build-standalone-host.ts --arch x64 --out .tmp/standalone-host`
const STANDALONE_HOST_TARBALL_FLOOR_STEP = `      - name: Check standalone Linux x64 Host native platform floor
        run: bun scripts/check-native-platform-floor.ts .tmp/standalone-host/openwaggle-host-*.tar.gz`
const STANDALONE_HOST_TARBALL_SMOKE_STEP = `      - name: Smoke standalone Linux x64 Host tarball
        run: bun scripts/standalone-tarball-smoke.ts .tmp/standalone-host/openwaggle-host-*.tar.gz --expect-channel dev`
const STANDALONE_HOST_INSTALL_SMOKE_STEP = `      - name: Smoke standalone Linux x64 Host install script
        run: bun scripts/standalone-install-smoke.ts .tmp/standalone-host/openwaggle-host-*.tar.gz`
/*
 * `openwaggle update` from the built tarball to a later version served on loopback, then to one
 * whose Session Host cannot start, which must move `current` back (ADR 0095).
 */
const STANDALONE_HOST_UPDATE_SMOKE_STEP = `      - name: Smoke standalone Linux x64 Host update and rollback
        run: bun scripts/standalone-update-smoke.ts .tmp/standalone-host/openwaggle-host-*.tar.gz`

/** The Unit Tests steps after `bun run test:unit`. */
export const NODE_RUNTIME_UNIT_STEPS = [
  NODE_RUNTIME_UNIT_STEP,
  HOST_NODE_SMOKE_STEP,
  ELECTRON_AS_NODE_HOST_SMOKE_STEP,
  NODE_26_SETUP_STEP,
  HOST_NODE_26_TESTS_STEP,
  NODE_26_HOST_NODE_SMOKE_STEP,
  NODE_26_STANDALONE_CLI_SMOKE_STEP,
  STANDALONE_HOST_TARBALL_BUILD_STEP,
  STANDALONE_HOST_TARBALL_FLOOR_STEP,
  STANDALONE_HOST_TARBALL_SMOKE_STEP,
  STANDALONE_HOST_INSTALL_SMOKE_STEP,
  STANDALONE_HOST_UPDATE_SMOKE_STEP,
] as const
