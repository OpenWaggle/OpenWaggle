/**
 * Public entry of the emitted server CLI module (`server-cli-module.js`, ADR 0095):
 * `openwaggle providers`, `openwaggle setup`, `openwaggle uninstall`, and the standalone build's
 * `openwaggle update`.
 */
export { runProvidersCli } from './providers-cli'
export { runSetupCli } from './setup-cli'
export { runStandaloneUpdateCli } from './standalone-update-cli'
export { runUninstallCli } from './uninstall-cli'
