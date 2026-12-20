import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { frameRuntimeImportPlugin } from './scripts/vite/frame-runtime-import'
import { ISOLATED_SOURCE_CONTROL_CLI_ENV } from './scripts/vitest-source-control-env'
import {
  BUN_RUNTIME_ALIASES,
  NODE_TIER_TIMEOUTS,
  REUSED_WORKER_SETUP,
  REUSED_WORKERS,
  TEST_REPORTERS,
  TEST_TEMPORARY_ROOT_SETUP,
  TEST_TIME_ZONE_ENV,
} from './scripts/test-support/vitest-tier-options'

export default defineConfig({
  plugins: [frameRuntimeImportPlugin()],
  resolve: {
    alias: {
      ...BUN_RUNTIME_ALIASES,
      '@': resolve('src/renderer/src'),
      '@shared': resolve('src/shared'),
      '@openwaggle/extension-sdk': resolve('packages/extension-sdk/src'),
      '@openwaggle/pi-waggle': resolve('packages/pi-waggle/src'),
      '@openwaggle/waggle-core': resolve('packages/waggle-core/src'),
    },
  },
  test: {
    reporters: TEST_REPORTERS,
    environment: 'node',
    ...REUSED_WORKERS,
    globalSetup: [TEST_TEMPORARY_ROOT_SETUP],
    setupFiles: [
      REUSED_WORKER_SETUP,
      'scripts/test-support/isolate-user-home.ts',
      'src/main/test-support/isolate-user-mcp-files.ts',
      'src/main/test-support/host-shell-bindings.ts',
      'src/main/test-support/child-script-sources.ts',
      'src/main/install-node-platform-services.ts',
    ],
    env: { ...ISOLATED_SOURCE_CONTROL_CLI_ENV, ...TEST_TIME_ZONE_ENV },
    include: [
      'src/**/*.unit.test.ts',
      'packages/**/*.unit.test.ts',
      'scripts/**/*.unit.test.ts',
      'functions/**/*.unit.test.ts',
      'website/src/lib/**/*.unit.test.ts',
      'e2e/support/**/*.unit.test.ts',
    ],
    ...NODE_TIER_TIMEOUTS,
    coverage: {
      enabled: false,
    },
  },
})
