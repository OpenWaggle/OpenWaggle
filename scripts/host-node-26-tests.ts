import { spawnSync } from 'node:child_process'
import { nodeRuntime } from './support/node-runtime'

/**
 * The Session Host's own tests, which CI runs on Node.js 26 (`bun scripts/host-node-26-tests.ts`
 * after `prepare:native:node`) until the desktop app moves to Electron 46, whose Node is 26 too
 * (ADR 0090). Every other tier runs on Electron's Node.js 24 alone until then.
 *
 * `host-node-26-tests.unit.test.ts` fails when a test of the Host's folders, or of a Host file
 * named in `HOST_TEST_NAME_PATTERN`, is not listed here.
 */
export const HOST_NODE_26_UNIT_TESTS = [
  'src/main/__tests__/cli-entry-graph.unit.test.ts',
  'src/main/__tests__/host-entry-graph.unit.test.ts',
  'src/main/__tests__/host-main-teardown.unit.test.ts',
  'src/main/__tests__/node-command-entry.unit.test.ts',
  'src/main/__tests__/host-process-failure-policy.unit.test.ts',
  'src/main/__tests__/session-host-quit-signals.unit.test.ts',
  'src/main/__tests__/session-host-run-embedding-model.unit.test.ts',
  'src/main/__tests__/session-host-run-proxy.unit.test.ts',
  'src/main/__tests__/session-host-run-serve.unit.test.ts',
  'src/main/adapters/__tests__/routed-browser-preview-automation-service.unit.test.ts',
  'src/main/adapters/__tests__/stale-lock-takeover.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/headless-browser-action-deadline.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/headless-browser-cdp.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/headless-browser-pool.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/headless-browser-races.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/headless-browser-stop.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-cli.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-directory-live.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-environment.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-install-begin.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-install-folder.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-install.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-module.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-preview-automation-live.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-setup.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/host-headless-browser-launch.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/playwright-browser-installer.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-browser-lease.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-engine.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-findings.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-page-functions.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-proxy-tunnel.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-proxy.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-routing.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-snapshot.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-static.unit.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-theme.unit.test.ts',
  'src/main/boot/__tests__/host-early-quit-signals.unit.test.ts',
  'src/main/boot/__tests__/node-entry-invocation.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-build-identity.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-child-script-runtime.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-command-process.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-desktop-instance-lock.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-host-desktop-ui.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-host-shell-xdg.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-host-state-root.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-host-trash.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-process-start-time.unit.test.ts',
  'src/main/adapters/node-host/__tests__/node-sentry-error-reporter.unit.test.ts',
  'src/main/adapters/secrets/__tests__/host-secret-import.unit.test.ts',
  'src/main/adapters/secrets/__tests__/host-secret-key-location.unit.test.ts',
  'src/main/adapters/secrets/__tests__/host-secret-sealing.unit.test.ts',
  'src/main/adapters/secrets/__tests__/keychain-secret-move-recording.unit.test.ts',
  'src/main/adapters/secrets/__tests__/keychain-secret-move-rollback.unit.test.ts',
  'src/main/adapters/secrets/__tests__/keychain-secret-move.unit.test.ts',
  'src/main/adapters/secrets/__tests__/keychain-secret-sources.unit.test.ts',
  'src/main/adapters/secrets/__tests__/keychain-secrets-unopened.unit.test.ts',
  'src/main/adapters/secrets/__tests__/owner-file-secret-store.unit.test.ts',
  'src/main/adapters/secrets/__tests__/secret-file-durability.unit.test.ts',
  'src/main/adapters/secrets/__tests__/secret-file-placement.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/desktop-host-service-script.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/providers-cli.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/server-cli-network-proxy.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/server-system.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/setup-cli.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/setup-service.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-host-versions.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-release-checks.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-release-source.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-tarball-entries.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-cli.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-download-sweep.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-guard.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-lock.unit.test.ts',
  'src/main/adapters/protected-files/__tests__/lock-files.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-pending.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-platform.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/standalone-update-rollback.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/systemd-service.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/uninstall-cli.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/uninstall-desktop-entry.unit.test.ts',
  'src/main/adapters/server-cli/__tests__/uninstall-purge.unit.test.ts',
  'src/main/application/__tests__/desktop-relay.unit.test.ts',
  'src/main/host-shell/__tests__/error-reporter-sdk.unit.test.ts',
  'src/main/host-shell/__tests__/host-shell-slot.unit.test.ts',
  'src/main/session-host/__tests__/desktop-relay-handler.unit.test.ts',
  'src/main/session-host/__tests__/local-session-host-launch-node.unit.test.ts',
  'src/main/session-host/__tests__/session-host-launch-command.unit.test.ts',
  'src/main/adapters/tool-process-groups/__tests__/tool-process-group-reaper.unit.test.ts',
  'src/main/adapters/tool-process-groups/__tests__/tool-process-group-tracker.unit.test.ts',
  'src/main/test-support/__tests__/host-shell-bindings.unit.test.ts',
] as const

export const HOST_NODE_26_INTEGRATION_TESTS = [
  'src/main/adapters/host-browser/__tests__/headless-browser-launch.integration.test.ts',
  'src/main/adapters/network-proxy/__tests__/host-proxy-dispatcher.integration.test.ts',
  'src/main/adapters/pi/agent-kernel/__tests__/recorded-process-group-operations.integration.test.ts',
  'src/main/adapters/pi/mcp/__tests__/pi-mcp-stdio-process-group-record.integration.test.ts',
  'src/main/adapters/host-browser/__tests__/host-browser-download.integration.test.ts',
  'src/main/adapters/host-browser/__tests__/playwright-browser-installer.integration.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check-frame-rules.integration.test.ts',
  'src/main/adapters/host-browser/__tests__/visualization-check.integration.test.ts',
  'src/main/session-host/__tests__/appimage-session-host-launch.integration.test.ts',
  'src/main/session-host/__tests__/local-session-host-runtime.integration.test.ts',
  'src/main/session-host/__tests__/desktop-relay.integration.test.ts',
  'src/main/adapters/tool-process-groups/__tests__/host-command-process-groups.integration.test.ts',
  'src/main/adapters/tool-process-groups/__tests__/tool-process-group-reaper.integration.test.ts',
  'scripts/__tests__/standalone-update-flock.integration.test.ts',
] as const

/** The folders whose every test is a Host test. */
export const HOST_TEST_FOLDERS = [
  'src/main/adapters/host-browser/__tests__',
  'src/main/adapters/node-host/__tests__',
  'src/main/adapters/secrets/__tests__',
  'src/main/adapters/server-cli/__tests__',
  'src/main/host-shell/__tests__',
  'src/main/adapters/tool-process-groups/__tests__',
] as const

/**
 * Test files elsewhere that test the Host's Node entry, the standalone build's commands on Node
 * (ADR 0095), its lifecycle, the desktop relay, the
 * AppImage launcher or the routing of the agent's browser tools (ADR 0094), by the name of the file
 * they test.
 */
export const HOST_TEST_NAME_PATTERN =
  /^(?:host-main|host-early-quit-signals|host-entry-graph|cli-entry-graph|node-command-entry|node-entry-invocation|host-process-failure-policy|session-host-quit-signals|session-host-run|desktop-relay|gui-desktop-relay|appimage-session-host|session-host-launch-command|host-shell-bindings|routed-browser-preview-automation-service)[.-]/u

const FAILURE_EXIT_CODE = 1
/** `bun scripts/host-node-26-tests.ts <vitest arguments>`: they follow the runtime and the script. */
const ARGUMENT_START_INDEX = 2

if (import.meta.main) {
  const node = nodeRuntime().execPath
  const runs = [
    ['vitest.unit.config.ts', HOST_NODE_26_UNIT_TESTS],
    ['vitest.integration.config.ts', HOST_NODE_26_INTEGRATION_TESTS],
  ] as const
  for (const [config, files] of runs) {
    const result = spawnSync(
      node,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '-c',
        config,
        ...files,
        ...process.argv.slice(ARGUMENT_START_INDEX),
      ],
      { env: { ...process.env, VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true' }, stdio: 'inherit' },
    )
    if (result.error) console.error(result.error.message)
    if (result.status !== 0) process.exit(result.status ?? FAILURE_EXIT_CODE)
  }
}
