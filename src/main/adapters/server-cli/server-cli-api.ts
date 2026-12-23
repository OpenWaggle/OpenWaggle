/**
 * The server CLI commands (ADR 0095): `openwaggle providers`, `openwaggle setup`,
 * `openwaggle uninstall`, and the standalone build's `openwaggle update`. `command-cli-entry.ts`
 * and, for `update`, `node-command-entry.ts` load them with `import()` when one of them runs, so a
 * process that starts for anything else never evaluates them. They are bundled with the entries
 * that route them, the desktop app's `index.js` and the standalone `cli-main.js`.
 */
export { runProvidersCli } from './providers-cli'
export { runSetupCli } from './setup-cli'
export { runStandaloneUpdateCli } from './standalone-update-cli'
export { runUninstallCli } from './uninstall-cli'
