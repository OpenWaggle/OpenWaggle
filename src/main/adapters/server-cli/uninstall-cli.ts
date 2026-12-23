import * as Effect from 'effect/Effect'
import { CLI_EXIT, cliExitCodeForKind } from '../../cli-error'
import { validateCommandCliOptions } from '../../command-cli-option-contract'
import { writeCliStdout } from '../../cli-stdout'
import { openPromptTerminal } from '../../host-update-prompt'
import { hasFlag, parseMcpCliArguments } from '../../mcp-cli-arguments'
import { PlatformServicesLive } from '../../platform/platform-services'
import { sessionsCliResponseText, writeSessionsCliError } from '../../sessions-cli-output'
import { stopHostForUpdateState } from './host-stop'
import { makeServerSystem } from './server-system'
import { linuxInstallPaths } from './linux-install-paths'
import {
  INSTALL_SERVER_COMMAND,
  type UninstallCliDependencies,
  type UninstallReport,
  uninstallDesktopApp,
  uninstallStandaloneHost,
} from './uninstall-flows'

export type { UninstallCliDependencies } from './uninstall-flows'

const ZERO_POSITIONALS = 0
const UNINSTALL_OPTIONS = ['yes', 'y', 'desktop', 'purge-data', 'json', 'help', 'h'] as const
const UNINSTALL_BOOLEAN_OPTIONS = new Set([
  'yes',
  'y',
  'desktop',
  'purge-data',
  'json',
  'help',
  'h',
])

export function defaultUninstallCliDependencies() {
  const dependencies: UninstallCliDependencies = {
    system: makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
    stopHost: stopHostForUpdateState,
    installStandaloneTarball: async () => {
      const system = await Effect.runPromise(
        makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
      )
      const exitCode = await Effect.runPromise(
        system.runInteractive('bash', ['-c', INSTALL_SERVER_COMMAND]),
      )
      return exitCode === 0
    },
    openTerminal: openPromptTerminal,
    writeStdout: writeCliStdout,
    writeStderr: (text) => {
      process.stderr.write(text)
    },
  }
  return dependencies
}

export function uninstallCliUsage() {
  return `OpenWaggle uninstall

Remove the standalone Linux Session Host (or the Linux desktop AppImage with
--desktop) and clean up its systemd user service. User sessions, settings,
~/.openwaggle/, and ~/.pi/ are kept unless --purge-data is passed (which still
keeps ~/.openwaggle/ and ~/.pi/). Systemd lingering is left as it was.

Usage:
  openwaggle uninstall [--yes] [--desktop] [--purge-data] [--json]

Options:
  -y, --yes         Proceed without interactive confirmation. Stops the Session Host
                    only when it is idle (host stop --update --if-idle), so uninstall
                    exits 6 and removes nothing while agent runs are active
  --desktop         Remove the Linux desktop AppImage instead of the standalone Host
  --purge-data      Permanently delete Sessions, settings, and app data/cache (keeps
                    ~/.openwaggle and ~/.pi). With --yes or --json it deletes them
                    without asking
  --json            Print the uninstall summary as JSON (implies --yes)
  -h, --help        Show this help`
}

function emptyReport() {
  return {
    target: 'none',
    removedPaths: [],
    serviceAction: 'none',
    lingerLeftUnchanged: true,
    dataPurged: false,
  } satisfies UninstallReport
}

async function emitEmptyReport(
  message: string,
  json: boolean,
  dependencies: UninstallCliDependencies,
) {
  if (json) {
    await dependencies.writeStdout(sessionsCliResponseText('uninstall', emptyReport(), true))
    return CLI_EXIT.SUCCESS
  }
  await dependencies.writeStdout(`${message}\n`)
  return CLI_EXIT.SUCCESS
}

async function executeLinuxUninstall(input: {
  readonly yes: boolean
  readonly desktopFlag: boolean
  readonly purgeData: boolean
  readonly json: boolean
  readonly dependencies: UninstallCliDependencies
}) {
  const { yes, desktopFlag, purgeData, json, dependencies } = input
  const system = await Effect.runPromise(dependencies.system)
  if (system.platform !== 'linux') {
    const hint =
      system.platform === 'darwin'
        ? 'On macOS, uninstall with `brew uninstall openwaggle` or remove /Applications/OpenWaggle.app.'
        : 'On Windows, uninstall OpenWaggle from Settings > Apps.'
    return emitEmptyReport(hint, json, dependencies)
  }
  const paths = linuxInstallPaths(system)
  const [hasStandalone, hasDesktopApp] = await Promise.all([
    Effect.runPromise(system.exists(paths.hostRoot)),
    Effect.runPromise(system.isExecutable(paths.appImagePath)),
  ])
  const targetDesktop = desktopFlag || (!hasStandalone && hasDesktopApp)
  if (!targetDesktop && !hasStandalone) {
    return emitEmptyReport(
      'No OpenWaggle standalone Session Host installation was found.',
      json,
      dependencies,
    )
  }
  if (targetDesktop && !hasDesktopApp) {
    return emitEmptyReport(
      `No OpenWaggle desktop app was found at ${paths.appImagePath}.`,
      json,
      dependencies,
    )
  }
  const log = (line: string) => {
    if (!json) void dependencies.writeStdout(`${line}\n`)
  }
  const terminal = yes ? null : dependencies.openTerminal()
  try {
    const outcome = targetDesktop
      ? await uninstallDesktopApp({
          system,
          hasStandalone,
          yes,
          purgeData,
          terminal,
          dependencies,
          log,
        })
      : await uninstallStandaloneHost({
          system,
          hasDesktopApp,
          yes,
          purgeData,
          terminal,
          dependencies,
          log,
        })
    if (json) {
      await dependencies.writeStdout(sessionsCliResponseText('uninstall', outcome.report, true))
    }
    return outcome.exitCode
  } finally {
    terminal?.close()
  }
}

export async function runUninstallCli(
  args: readonly string[],
  dependencies: UninstallCliDependencies = defaultUninstallCliDependencies(),
) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  if (hasFlag(parsed, 'help') || hasFlag(parsed, 'h')) {
    await dependencies.writeStdout(`${uninstallCliUsage()}\n`)
    return CLI_EXIT.SUCCESS
  }
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle uninstall',
      route: 'uninstall',
      arguments: parsed,
      optionsByRoute: { uninstall: UNINSTALL_OPTIONS },
      booleanOptions: UNINSTALL_BOOLEAN_OPTIONS,
      argumentsByRoute: { uninstall: { minimum: ZERO_POSITIONALS, maximum: ZERO_POSITIONALS } },
    })
    return await executeLinuxUninstall({
      yes: json || hasFlag(parsed, 'yes') || hasFlag(parsed, 'y'),
      desktopFlag: hasFlag(parsed, 'desktop'),
      purgeData: hasFlag(parsed, 'purge-data'),
      json,
      dependencies,
    })
  } catch (error) {
    return cliExitCodeForKind(writeSessionsCliError(error, json, dependencies.writeStderr))
  }
}
