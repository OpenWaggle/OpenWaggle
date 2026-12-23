import * as Effect from 'effect/Effect'
import { CLI_EXIT } from '../../cli-error'
import type { OpenedTerminal } from '../terminal-io/terminal-io'
import {
  detectSystemdUserManager,
  disableAndRemoveSystemdService,
  installAndStartSystemdService,
  type ServerSystem,
  servicePointsToDesktopApp,
  SYSTEMD_SERVICE_NAME,
  writeSystemdServiceFiles,
} from './systemd-service'
import { linuxInstallPaths } from './linux-install-paths'
import {
  askConfirm,
  askDesktopServiceHandoff,
  confirmPurgeDataIfNeeded,
  purgeAppDataDirectories,
  removeExistingPaths,
  removeManagedCliShimIfOwned,
  stopHostSafely,
  writeManagedStandaloneShimIfSafe,
} from './uninstall-helpers'

const APPIMAGE_WORK_FOLDER = 'session-host-appimage'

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
  /** With `--purge-data`, the install that still uses the app data, so it was kept. */
  readonly dataKeptFor?: 'desktop-app' | 'standalone'
}

const DATA_KEPT_MESSAGES = {
  'desktop-app':
    'Kept OpenWaggle app data (--purge-data) because the desktop app, still installed, uses it too. To delete it, run: openwaggle uninstall --desktop --purge-data',
  standalone:
    'Kept OpenWaggle app data (--purge-data) because the standalone Session Host, still installed, uses it too. To delete it, run: openwaggle uninstall --purge-data',
} as const

/** Purges the app data, or says which remaining install keeps it. */
async function purgeOrKeepData(input: {
  readonly system: ServerSystem
  readonly purgeData: boolean
  readonly keptFor: 'desktop-app' | 'standalone' | null
  readonly removedPaths: string[]
  readonly log: (line: string) => void
}) {
  const { system, purgeData, keptFor, removedPaths, log } = input
  if (!purgeData) return { dataPurged: false }
  if (keptFor !== null) {
    log(DATA_KEPT_MESSAGES[keptFor])
    return { dataPurged: false, dataKeptFor: keptFor }
  }
  await purgeAppDataDirectories(system, removedPaths)
  log('Removed OpenWaggle app data and cache directories (kept ~/.openwaggle and ~/.pi).')
  return { dataPurged: true }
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
  if (!(await confirmPurgeDataIfNeeded(system, purgeData && !hasDesktopApp, yes, terminal, log))) {
    return cancelledResult('standalone')
  }
  if (!hasDesktopApp && !(await stopHostSafely(dependencies.stopHost, yes, log))) {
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
  const data = await purgeOrKeepData({
    system,
    purgeData,
    keptFor: hasDesktopApp ? 'desktop-app' : null,
    removedPaths,
    log,
  })
  log('Systemd lingering was left as it was.')
  return {
    exitCode: CLI_EXIT.SUCCESS,
    report: {
      target: 'standalone',
      removedPaths,
      serviceAction,
      lingerLeftUnchanged: true,
      ...data,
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
    await writeManagedStandaloneShimIfSafe(system, paths.standaloneCurrentLauncher)
    if (!unitExists) return 'none' as const
    const standaloneTarget = {
      kind: 'standalone' as const,
      launcherPath: paths.standaloneCurrentLauncher,
      hostRoot: paths.hostRoot,
    }
    if (await Effect.runPromise(detectSystemdUserManager(system))) {
      try {
        await Effect.runPromise(installAndStartSystemdService(system, standaloneTarget))
        log(`Pointed ${SYSTEMD_SERVICE_NAME} back to the standalone Session Host.`)
        return 'switched-to-standalone' as const
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        log(`Could not restart ${SYSTEMD_SERVICE_NAME} for the standalone Host (${detail}).`)
        return 'none' as const
      }
    }
    await Effect.runPromise(writeSystemdServiceFiles(system, standaloneTarget))
    log(`Updated ${SYSTEMD_SERVICE_NAME} to point back to the standalone Session Host.`)
    return 'switched-to-standalone' as const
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
  if (!(await confirmPurgeDataIfNeeded(system, purgeData && !hasStandalone, yes, terminal, log))) {
    return cancelledResult('desktop-app')
  }
  if (!(await stopHostSafely(dependencies.stopHost, yes, log))) {
    return cancelledResult('desktop-app')
  }
  const removedPaths: string[] = []
  await removeExistingPaths(
    system,
    [
      paths.appImagePath,
      paths.appImageVersionPath,
      ...paths.desktopEntryPaths,
      paths.desktopHostServiceScript,
      // The AppImage Host's work folders, with what a killed launcher or service left in them,
      // such as a whole extracted image (scripts/appimage-session-host.sh, desktop-host-service.sh)
      system.join(system.userDataDir, APPIMAGE_WORK_FOLDER),
      system.join(system.xdgStateHome, 'openwaggle', APPIMAGE_WORK_FOLDER),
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
  const data = await purgeOrKeepData({
    system,
    purgeData,
    keptFor: hasStandalone || serviceAction === 'installed-standalone' ? 'standalone' : null,
    removedPaths,
    log,
  })
  log('Systemd lingering was left as it was.')
  return {
    exitCode: CLI_EXIT.SUCCESS,
    report: {
      target: 'desktop-app',
      removedPaths,
      serviceAction,
      lingerLeftUnchanged: true,
      ...data,
    } satisfies UninstallReport,
  }
}
