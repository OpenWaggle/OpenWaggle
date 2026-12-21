import * as Effect from 'effect/Effect'
import { CLI_EXIT } from '../../cli-error'
import { type OpenedTerminal, openLinePrompt } from '../terminal-io/terminal-io'
import {
  detectSystemdUserManager,
  disableAndRemoveSystemdService,
  installAndStartSystemdService,
  isManagedCliShim,
  linuxInstallPaths,
  renderStandaloneCliShim,
  type ServerSystem,
  servicePointsToDesktopApp,
  SYSTEMD_SERVICE_NAME,
} from './systemd-service'

const SHIM_FILE_MODE = 0o755
export const INSTALL_SERVER_COMMAND =
  'curl -fsSL https://openwaggle.ai/install | bash -s -- --server'

export interface UninstallReport {
  readonly target: 'standalone' | 'desktop-app' | 'none'
  readonly cancelled?: boolean
  readonly removedPaths: readonly string[]
  readonly serviceAction:
    | 'disabled-and-removed'
    | 'switched-to-standalone'
    | 'kept-desktop-service'
    | 'installed-standalone'
    | 'none'
  readonly lingerLeftUnchanged: boolean
  readonly dataPurged: boolean
}

export interface UninstallCliDependencies {
  readonly system: Effect.Effect<ServerSystem>
  readonly stopHost: (options: { readonly ifIdle: boolean }) => Promise<string>
  readonly installStandaloneTarball: () => Promise<boolean>
  readonly openTerminal: () => OpenedTerminal | null
  readonly writeStdout: (text: string) => Promise<void>
  readonly writeStderr: (text: string) => void
}

function cancelledResult(target: 'standalone' | 'desktop-app') {
  return {
    exitCode: CLI_EXIT.CONFLICT,
    report: {
      target,
      cancelled: true,
      removedPaths: [],
      serviceAction: 'none',
      lingerLeftUnchanged: true,
      dataPurged: false,
    } satisfies UninstallReport,
  }
}

async function askPromptLine(terminal: OpenedTerminal | null, question: string) {
  if (!terminal) return null
  const prompt = openLinePrompt(terminal)
  try {
    const answer = await prompt.askLine(question)
    return answer.kind === 'line' ? answer.text.trim().toLowerCase() : null
  } finally {
    prompt.close()
  }
}

async function askConfirm(terminal: OpenedTerminal | null, question: string, defaultYes: boolean) {
  const trimmed = await askPromptLine(terminal, question)
  if (trimmed === null) return terminal === null ? defaultYes : false
  return trimmed === '' ? defaultYes : trimmed === 'y' || trimmed === 'yes'
}

async function askDesktopServiceHandoff(terminal: OpenedTerminal | null) {
  const trimmed = await askPromptLine(
    terminal,
    `${SYSTEMD_SERVICE_NAME} uses the desktop app's Session Host. Install the standalone Host tarball so the service keeps running [i], or turn the service off [o] (default)? `,
  )
  return trimmed === 'i' || trimmed === 'install' ? ('install' as const) : ('off' as const)
}

async function removeManagedCliShimIfOwned(system: ServerSystem, removedPaths: string[]) {
  const paths = linuxInstallPaths(system)
  const content = await Effect.runPromise(system.readFile(paths.cliShimPath))
  if (isManagedCliShim(content)) {
    await Effect.runPromise(system.removePath(paths.cliShimPath))
    removedPaths.push(paths.cliShimPath)
  }
}

async function removeExistingPaths(
  system: ServerSystem,
  candidates: readonly string[],
  removedPaths: string[],
) {
  const existing = await Promise.all(
    candidates.map(async (target) => ({
      target,
      exists: await Effect.runPromise(system.exists(target)),
    })),
  )
  const present = existing.filter((entry) => entry.exists).map((entry) => entry.target)
  await Promise.all(present.map((target) => Effect.runPromise(system.removePath(target))))
  removedPaths.push(...present)
}

async function purgeAppDataDirectories(system: ServerSystem, removedPaths: string[]) {
  const cacheDir = system.join(system.xdgCacheHome, 'openwaggle')
  await removeExistingPaths(system, [system.userDataDir, cacheDir], removedPaths)
}

async function stopHostSafely(
  dependencies: UninstallCliDependencies,
  ifIdle: boolean,
  log: (line: string) => void,
) {
  const state = await dependencies.stopHost({ ifIdle }).catch(() => 'not-running')
  if (state === 'cancelled') {
    log('Uninstall cancelled because active agent runs are still working.')
    return false
  }
  if (state === 'desktop-open') {
    log('OpenWaggle desktop app is currently open. Quit it, then run uninstall again.')
    return false
  }
  return true
}

async function handleStandaloneServiceRemoval(
  system: ServerSystem,
  unitContent: string | null,
  removedPaths: string[],
  log: (line: string) => void,
) {
  if (unitContent === null) return 'none' as const
  if (servicePointsToDesktopApp(unitContent)) {
    log(`Kept ${SYSTEMD_SERVICE_NAME} because it runs the desktop app's Session Host.`)
    return 'kept-desktop-service' as const
  }
  const paths = linuxInstallPaths(system)
  await Effect.runPromise(disableAndRemoveSystemdService(system))
  removedPaths.push(paths.systemdUnitPath)
  log(`Disabled and removed ${SYSTEMD_SERVICE_NAME}.`)
  return 'disabled-and-removed' as const
}

export async function uninstallStandaloneHost(input: {
  readonly system: ServerSystem
  readonly hasDesktopApp: boolean
  readonly yes: boolean
  readonly purgeData: boolean
  readonly terminal: OpenedTerminal | null
  readonly dependencies: UninstallCliDependencies
  readonly log: (line: string) => void
}) {
  const { system, hasDesktopApp, yes, purgeData, terminal, dependencies, log } = input
  const paths = linuxInstallPaths(system)
  if (!yes) {
    const confirmed = await askConfirm(
      terminal,
      `Remove the OpenWaggle standalone Session Host from ${paths.hostRoot}? [y/N] `,
      false,
    )
    if (!confirmed) {
      log('Uninstall cancelled.')
      return cancelledResult('standalone')
    }
  }
  if (!hasDesktopApp && !(await stopHostSafely(dependencies, yes, log))) {
    return cancelledResult('standalone')
  }
  const unitContent = await Effect.runPromise(system.readFile(paths.systemdUnitPath))
  const removedPaths: string[] = []
  const serviceAction = await handleStandaloneServiceRemoval(system, unitContent, removedPaths, log)
  if (await Effect.runPromise(system.exists(paths.hostRoot))) {
    await Effect.runPromise(system.removePath(paths.hostRoot))
    removedPaths.push(paths.hostRoot)
    log(`Removed ${paths.hostRoot}.`)
  }
  if (!hasDesktopApp) await removeManagedCliShimIfOwned(system, removedPaths)
  let dataPurged = false
  if (purgeData && !hasDesktopApp) {
    await purgeAppDataDirectories(system, removedPaths)
    dataPurged = true
    log('Removed OpenWaggle app data and cache directories (kept ~/.openwaggle and ~/.pi).')
  }
  log('Systemd lingering was left as it was.')
  return {
    exitCode: CLI_EXIT.SUCCESS,
    report: {
      target: 'standalone',
      removedPaths,
      serviceAction,
      lingerLeftUnchanged: true,
      dataPurged,
    } satisfies UninstallReport,
  }
}

async function handleDesktopServiceHandoff(input: {
  readonly system: ServerSystem
  readonly hasStandalone: boolean
  readonly unitExists: boolean
  readonly yes: boolean
  readonly terminal: OpenedTerminal | null
  readonly dependencies: UninstallCliDependencies
  readonly removedPaths: string[]
  readonly log: (line: string) => void
}) {
  const { system, hasStandalone, unitExists, yes, terminal, dependencies, removedPaths, log } =
    input
  const paths = linuxInstallPaths(system)
  if (hasStandalone) {
    await Effect.runPromise(
      system.writeFile(
        paths.cliShimPath,
        renderStandaloneCliShim(paths.standaloneCurrentLauncher),
        SHIM_FILE_MODE,
      ),
    )
    if (unitExists && (await Effect.runPromise(detectSystemdUserManager(system)))) {
      await Effect.runPromise(
        installAndStartSystemdService(system, {
          kind: 'standalone',
          launcherPath: paths.standaloneCurrentLauncher,
          hostRoot: paths.hostRoot,
        }),
      )
      log(`Pointed ${SYSTEMD_SERVICE_NAME} back to the standalone Session Host.`)
      return 'switched-to-standalone' as const
    }
    return 'none' as const
  }
  if (!unitExists) {
    await removeManagedCliShimIfOwned(system, removedPaths)
    return 'none' as const
  }
  const choice = yes ? 'off' : await askDesktopServiceHandoff(terminal)
  if (choice === 'install' && (await dependencies.installStandaloneTarball())) {
    log('Installed the standalone Session Host so the boot service keeps running.')
    return 'installed-standalone' as const
  }
  await Effect.runPromise(disableAndRemoveSystemdService(system))
  removedPaths.push(paths.systemdUnitPath)
  await removeManagedCliShimIfOwned(system, removedPaths)
  log(
    `Turned off ${SYSTEMD_SERVICE_NAME} because it used the desktop app's Session Host. To install the standalone Host later, run: ${INSTALL_SERVER_COMMAND}`,
  )
  return 'disabled-and-removed' as const
}

export async function uninstallDesktopApp(input: {
  readonly system: ServerSystem
  readonly hasStandalone: boolean
  readonly yes: boolean
  readonly purgeData: boolean
  readonly terminal: OpenedTerminal | null
  readonly dependencies: UninstallCliDependencies
  readonly log: (line: string) => void
}) {
  const { system, hasStandalone, yes, purgeData, terminal, dependencies, log } = input
  const paths = linuxInstallPaths(system)
  if (!yes) {
    const confirmed = await askConfirm(
      terminal,
      `Remove the OpenWaggle desktop app at ${paths.appImagePath}? [y/N] `,
      false,
    )
    if (!confirmed) {
      log('Uninstall cancelled.')
      return cancelledResult('desktop-app')
    }
  }
  if (!(await stopHostSafely(dependencies, yes, log))) return cancelledResult('desktop-app')
  const removedPaths: string[] = []
  await removeExistingPaths(
    system,
    [
      paths.appImagePath,
      paths.appImageVersionPath,
      paths.desktopEntryPath,
      paths.desktopHostServiceScript,
    ],
    removedPaths,
  )
  log(`Removed ${paths.appImagePath}.`)
  const unitExists = await Effect.runPromise(system.exists(paths.systemdUnitPath))
  const serviceAction = await handleDesktopServiceHandoff({
    system,
    hasStandalone,
    unitExists,
    yes,
    terminal,
    dependencies,
    removedPaths,
    log,
  })
  let dataPurged = false
  if (purgeData && !hasStandalone && serviceAction !== 'installed-standalone') {
    await purgeAppDataDirectories(system, removedPaths)
    dataPurged = true
    log('Removed OpenWaggle app data and cache directories (kept ~/.openwaggle and ~/.pi).')
  }
  log('Systemd lingering was left as it was.')
  return {
    exitCode: CLI_EXIT.SUCCESS,
    report: {
      target: 'desktop-app',
      removedPaths,
      serviceAction,
      lingerLeftUnchanged: true,
      dataPurged,
    } satisfies UninstallReport,
  }
}
