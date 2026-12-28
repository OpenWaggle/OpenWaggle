import { CLI_BOOT_FILE_NAME } from '../host-main-file'
import type { CliShimServiceInput } from './cli-shim-service'

export const MANAGED_CLI_SHIM_MARKER = '# Managed by OpenWaggle. Bundled CLI command.'
export const LEGACY_MANAGED_CLI_SHIM_MARKER =
  '# Managed by OpenWaggle. Configure from Settings > Agent access.'

/** A packaged macOS app's executable, `<app>/Contents/MacOS/<name>`, and its `app.asar` beside. */
const MAC_APP_EXECUTABLE = /\/Contents\/MacOS\/[^/]+$/u
const MAC_APP_ARCHIVE = '/Contents/Resources/app.asar'

function shellQuote(value: string) {
  return `'${value.replaceAll("'", `'"'"'`)}'`
}

function linuxManagedCliShimContent(command: string) {
  return `#!/bin/sh
${MANAGED_CLI_SHIM_MARKER}
exec env OPENWAGGLE_CLI_OUTPUT_FD=3 ${command} "$@" 3>&1 1>/dev/null
`
}

/**
 * The command entry the app ships for `openwaggle host …` and `status` (ADR 0110): `out/main/cli-boot.js` in
 * the app's `app.asar`, or in the project a development build runs (`appPath`). Undefined for a
 * packaged executable outside an app bundle, whose shim then runs every command on Electron.
 */
export function macCliBootPath(input: Pick<CliShimServiceInput, 'executablePath' | 'appPath'>) {
  const appRoot =
    input.appPath ??
    (MAC_APP_EXECUTABLE.test(input.executablePath)
      ? input.executablePath.replace(MAC_APP_EXECUTABLE, MAC_APP_ARCHIVE)
      : undefined)
  return appRoot === undefined ? undefined : `${appRoot}/out/main/${CLI_BOOT_FILE_NAME}`
}

/**
 * On macOS, `openwaggle host …` and `openwaggle status` run the app's binary as Node with the
 * command entry, so they still work in a shell of an ended login, where Electron aborts before any JavaScript runs and the
 * person most needs `status` and `host restart` (ADR 0110). Every other command runs on
 * Electron, as before, and so does `host run`, which the command entry would otherwise take for
 * the standalone build's foreground Host. `scripts/install.sh` writes the same text for a
 * packaged app.
 */
function macManagedCliShimContent(input: CliShimServiceInput, command: string) {
  const cliBoot = macCliBootPath(input)
  const hostCommand =
    cliBoot === undefined
      ? ''
      : `if [ "$1" = status ] || { [ "$1" = host ] && [ "$2" != run ]; }; then
  exec env ELECTRON_RUN_AS_NODE=1 ${shellQuote(input.executablePath)} ${shellQuote(cliBoot)} "$@"
fi
`
  return `#!/bin/sh\n${MANAGED_CLI_SHIM_MARKER}\n${hostCommand}exec ${command} "$@"\n`
}

export function managedCliShimContent(input: CliShimServiceInput) {
  const arguments_ = input.appPath ? ` ${shellQuote(input.appPath)}` : ''
  const command = `${shellQuote(input.executablePath)}${arguments_}`
  if (input.platform === 'linux') return linuxManagedCliShimContent(command)
  return input.platform === 'darwin'
    ? macManagedCliShimContent(input, command)
    : `#!/bin/sh\n${MANAGED_CLI_SHIM_MARKER}\nexec ${command} "$@"\n`
}
