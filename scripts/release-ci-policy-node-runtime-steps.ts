/**
 * The exact Node.js setup and Node.js runtime steps of the CI test jobs, which the release CI
 * policy compares byte-for-byte with `.github/workflows/ci.yml` (see release-ci-policy-steps.ts).
 */
export const ACTION_SETUP_NODE = 'actions/setup-node@48b55a011bda9f5d6aeb4c2d9c7362e8dae4041e # v6'

/*
 * Node still runs Electron's tooling and the test tiers; Bun's own cache replaces setup-node's.
 * Jobs run on Node.js 24.23.0, the Node of Electron 45.6.1, which runs the desktop app and the
 * Session Host it starts. The Node tiers run again on Node.js 26, which can also run the Host.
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

/* Node.js 26's native module ABI differs from 24's, so its runs build the natives again. */
const NODE_26_RUNTIME_UNIT_STEP = `      - name: Unit tests of shipped Node.js code on Node.js 26
        run: bun run prepare:native:node && bun run test:node-runtime:raw`

/*
 * The Session Host's Node entry (out/main/host-main.js) must start, answer its probe and stop with
 * code 0 on SIGTERM. Unit Tests builds it once and runs it on each Node.js line.
 */
const HOST_NODE_SMOKE_STEP = `      - name: Session Host's Node entry on Node.js
        run: bunx electron-vite build --logLevel warn && bun scripts/host-node-smoke.ts "$(command -v node)"`
/* The desktop app starts its Host as the installed Electron run as Node, so the entry runs so too. */
const ELECTRON_AS_NODE_HOST_SMOKE_STEP = `      - name: Session Host's Node entry on Electron as Node.js
        run: bun scripts/host-node-smoke.ts --electron-as-node "$(node -p "require('electron')")"`
const NODE_26_HOST_NODE_SMOKE_STEP = `      - name: Session Host's Node entry on Node.js 26
        run: bun scripts/host-node-smoke.ts "$(command -v node)"`

/** The Unit Tests steps after `bun run test:unit`. */
export const NODE_RUNTIME_UNIT_STEPS = [
  NODE_RUNTIME_UNIT_STEP,
  HOST_NODE_SMOKE_STEP,
  ELECTRON_AS_NODE_HOST_SMOKE_STEP,
  NODE_26_SETUP_STEP,
  NODE_26_RUNTIME_UNIT_STEP,
  NODE_26_HOST_NODE_SMOKE_STEP,
] as const
