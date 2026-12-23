/**
 * The server CLI commands (ADR 0095): `openwaggle providers`, `openwaggle setup`, and
 * `openwaggle uninstall`. `command-cli-entry.ts` loads them with `import()` when one of them runs,
 * so a process that starts for anything else never evaluates them. They are bundled with the
 * entries that route them, the desktop app's `index.js` and the standalone `cli-main.js`.
 */
export { runProvidersCli } from './providers-cli'
export { runSetupCli } from './setup-cli'
export { runUninstallCli } from './uninstall-cli'
