import * as Effect from 'effect/Effect'
import {
  buildServicePath,
  DESKTOP_HOST_SERVICE_SCRIPT_NAME,
  renderDesktopHostServiceScript,
  renderSystemdUnit,
  SYSTEMD_SERVICE_NAME,
} from './systemd-unit-render'

export {
  buildServicePath,
  isManagedCliShim,
  renderDesktopHostServiceScript,
  renderStandaloneCliShim,
  renderSystemdUnit,
  servicePointsToDesktopApp,
  SYSTEMD_SERVICE_NAME,
  systemdExecQuote,
} from './systemd-unit-render'

const UNIT_FILE_MODE = 0o644
const SCRIPT_FILE_MODE = 0o755
const ROOT_UID = 0
/** Exceeds `TimeoutStopSec=35` on the unit so a draining Host never triggers a false timeout. */
const SYSTEMCTL_LIFECYCLE_TIMEOUT_MS = 45_000

/**
 * What the Host boot service runs on this Linux account (ADR 0095): one Host per account,
 * and the desktop app's Host wins whenever the desktop app is installed.
 */
export type PreferredHostTarget =
  | {
      readonly kind: 'desktop-app'
      readonly appImagePath: string
      readonly serviceScriptPath: string
    }
  | {
      readonly kind: 'standalone'
      readonly launcherPath: string
      readonly hostRoot: string
    }

export interface CommandOutcome {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Filesystem, process, and identity operations the server CLI needs; tests pass a fake. */
export interface ServerSystem {
  readonly platform: NodeJS.Platform
  readonly homeDir: string
  readonly xdgConfigHome: string
  readonly xdgDataHome: string
  readonly xdgCacheHome: string
  readonly userDataDir: string
  readonly username: string
  readonly uid: number | undefined
  /** Current account `PATH`, captured into the systemd unit so agent tools work at boot. */
  readonly envPath: string | undefined
  /** Executable path of the current OpenWaggle install, if resolved from a standalone root. */
  readonly currentStandaloneLauncher: string | undefined
  readonly exists: (filePath: string) => Effect.Effect<boolean>
  readonly isExecutable: (filePath: string) => Effect.Effect<boolean>
  readonly readFile: (filePath: string) => Effect.Effect<string | null>
  /** The path with every symbolic link followed, or null when it does not exist. */
  readonly realPath: (filePath: string) => Effect.Effect<string | null>
  readonly writeFile: (
    filePath: string,
    content: string,
    mode: number,
  ) => Effect.Effect<void, Error>
  readonly removePath: (filePath: string) => Effect.Effect<void, Error>
  /** Runs a command capturing stdout/stderr, without interactive stdin. */
  readonly exec: (
    command: string,
    args: readonly string[],
    options?: { readonly timeoutMs?: number },
  ) => Effect.Effect<CommandOutcome>
  /** Runs a command interactively (stdin inherited, e.g. for sudo password prompt). */
  readonly runInteractive: (
    command: string,
    args: readonly string[],
  ) => Effect.Effect<number, Error>
  readonly join: (...parts: readonly string[]) => string
}

export interface LinuxInstallPaths {
  readonly appDir: string
  readonly appImagePath: string
  readonly appImageVersionPath: string
  readonly desktopEntryPath: string
  readonly hostRoot: string
  readonly standaloneCurrentLauncher: string
  readonly desktopHostServiceScript: string
  readonly cliShimPath: string
  readonly systemdUnitDir: string
  readonly systemdUnitPath: string
}

export function linuxInstallPaths(
  system: Pick<ServerSystem, 'homeDir' | 'xdgConfigHome' | 'xdgDataHome' | 'join'>,
) {
  const appDir = system.join(system.homeDir, '.local', 'lib', 'openwaggle')
  const hostRoot = system.join(appDir, 'host')
  const systemdUnitDir = system.join(system.xdgConfigHome, 'systemd', 'user')
  return {
    appDir,
    appImagePath: system.join(appDir, 'OpenWaggle.AppImage'),
    appImageVersionPath: system.join(appDir, 'version'),
    desktopEntryPath: system.join(system.xdgDataHome, 'applications', 'openwaggle.desktop'),
    hostRoot,
    standaloneCurrentLauncher: system.join(hostRoot, 'current', 'bin', 'openwaggle'),
    desktopHostServiceScript: system.join(appDir, DESKTOP_HOST_SERVICE_SCRIPT_NAME),
    cliShimPath: system.join(system.homeDir, '.local', 'bin', 'openwaggle'),
    systemdUnitDir,
    systemdUnitPath: system.join(systemdUnitDir, SYSTEMD_SERVICE_NAME),
  } satisfies LinuxInstallPaths
}

/**
 * One Host per account (ADR 0095): when the desktop AppImage is present, the boot service runs
 * the desktop app's Host; otherwise it runs the standalone Host tarball's `bin/openwaggle`.
 */
export function resolvePreferredHostTarget(system: ServerSystem) {
  return Effect.gen(function* () {
    const paths = linuxInstallPaths(system)
    if (yield* system.isExecutable(paths.appImagePath)) {
      return {
        kind: 'desktop-app',
        appImagePath: paths.appImagePath,
        serviceScriptPath: paths.desktopHostServiceScript,
      } satisfies PreferredHostTarget
    }
    if (yield* system.isExecutable(paths.standaloneCurrentLauncher)) {
      return {
        kind: 'standalone',
        launcherPath: paths.standaloneCurrentLauncher,
        hostRoot: paths.hostRoot,
      } satisfies PreferredHostTarget
    }
    if (
      system.currentStandaloneLauncher &&
      (yield* system.isExecutable(system.currentStandaloneLauncher))
    ) {
      return {
        kind: 'standalone',
        launcherPath: system.currentStandaloneLauncher,
        hostRoot: paths.hostRoot,
      } satisfies PreferredHostTarget
    }
    return null
  })
}

export function detectSystemdUserManager(system: ServerSystem) {
  return Effect.gen(function* () {
    if (system.platform !== 'linux') return false
    if (!(yield* system.exists('/run/systemd/system'))) return false
    const check = yield* system.exec('systemctl', ['--user', 'show-environment'])
    return check.exitCode === 0
  })
}

export type LingerState = 'enabled' | 'disabled' | 'unknown'

export function readLingerState(system: ServerSystem) {
  return Effect.gen(function* () {
    if (!system.username) return 'unknown' as const
    const result = yield* system.exec('loginctl', [
      'show-user',
      system.username,
      '-p',
      'Linger',
      '--value',
    ])
    if (result.exitCode === 0) {
      const value = result.stdout.trim().toLowerCase()
      if (value === 'yes') return 'enabled' as const
      if (value === 'no') return 'disabled' as const
    }
    const lingerFile = system.join('/var/lib/systemd/linger', system.username)
    if (yield* system.exists(lingerFile)) return 'enabled' as const
    return 'unknown' as const
  })
}

export function enableLinger(system: ServerSystem, options: { readonly interactive: boolean }) {
  return Effect.gen(function* () {
    if (system.uid === ROOT_UID) {
      const direct = yield* system.exec('loginctl', ['enable-linger', system.username])
      return direct.exitCode === 0
        ? ({ status: 'enabled' } as const)
        : ({ status: 'failed', detail: direct.stderr.trim() || 'loginctl failed' } as const)
    }
    const passwordless = yield* system.exec('sudo', [
      '-n',
      'loginctl',
      'enable-linger',
      system.username,
    ])
    if (passwordless.exitCode === 0) return { status: 'enabled' } as const
    if (!options.interactive) return { status: 'needs-sudo' } as const
    const exitCode = yield* system.runInteractive('sudo', [
      '--',
      'loginctl',
      'enable-linger',
      system.username,
    ])
    return exitCode === 0
      ? ({ status: 'enabled' } as const)
      : ({ status: 'failed', detail: `sudo exited with status ${String(exitCode)}` } as const)
  })
}

export function writeSystemdServiceFiles(system: ServerSystem, target: PreferredHostTarget) {
  return Effect.gen(function* () {
    const paths = linuxInstallPaths(system)
    let changed = false
    if (target.kind === 'desktop-app') {
      const scriptContent = renderDesktopHostServiceScript(target.appImagePath)
      const existingScript = yield* system.readFile(target.serviceScriptPath)
      if (existingScript !== scriptContent) {
        yield* system.writeFile(target.serviceScriptPath, scriptContent, SCRIPT_FILE_MODE)
        changed = true
      }
    }
    const servicePath = buildServicePath(system.homeDir, system.envPath, paths.hostRoot)
    const unitContent = renderSystemdUnit(target, { servicePath })
    const existingUnit = yield* system.readFile(paths.systemdUnitPath)
    if (existingUnit !== unitContent) {
      yield* system.writeFile(paths.systemdUnitPath, unitContent, UNIT_FILE_MODE)
      changed = true
    }
    return { unitPath: paths.systemdUnitPath, changed }
  })
}

/**
 * What starting the service did: `started` an inactive unit, `running` left an active and
 * unchanged one alone, `restarted` a changed one, or `restart-deferred` kept the running Host,
 * because it refused to stop, and leaves the changed unit for its next start.
 */
export type ServiceStartOutcome = 'started' | 'running' | 'restarted' | 'restart-deferred'

export function installAndStartSystemdService(
  system: ServerSystem,
  target: PreferredHostTarget,
  options: {
    /**
     * Stops the running Host the way an update does before a changed unit restarts it, so its
     * agent runs are never killed: `false` keeps it running. Without it the restart goes ahead,
     * for a caller that has already stopped the Host.
     */
    readonly stopRunningHost?: () => Promise<boolean>
  } = {},
) {
  return Effect.gen(function* () {
    const { unitPath, changed } = yield* writeSystemdServiceFiles(system, target)
    if (changed) {
      const reload = yield* system.exec('systemctl', ['--user', 'daemon-reload'])
      if (reload.exitCode !== 0) {
        return yield* Effect.fail(
          new Error(`systemctl --user daemon-reload failed: ${reload.stderr.trim()}`),
        )
      }
    }
    const enable = yield* system.exec('systemctl', ['--user', 'enable', SYSTEMD_SERVICE_NAME])
    if (enable.exitCode !== 0) {
      return yield* Effect.fail(
        new Error(`systemctl --user enable failed: ${enable.stderr.trim()}`),
      )
    }
    const active = yield* system.exec('systemctl', [
      '--user',
      'is-active',
      '--quiet',
      SYSTEMD_SERVICE_NAME,
    ])
    if (active.exitCode === 0 && !changed) return { unitPath, outcome: 'running' as const }
    const stopRunningHost = options.stopRunningHost
    if (active.exitCode === 0 && stopRunningHost && !(yield* Effect.promise(stopRunningHost))) {
      return { unitPath, outcome: 'restart-deferred' as const }
    }
    const action = active.exitCode === 0 ? 'restart' : 'start'
    const outcome = yield* system.exec('systemctl', ['--user', action, SYSTEMD_SERVICE_NAME], {
      timeoutMs: SYSTEMCTL_LIFECYCLE_TIMEOUT_MS,
    })
    if (outcome.exitCode !== 0) {
      const detail = outcome.stderr.trim() || `exit code ${String(outcome.exitCode)}`
      return yield* Effect.fail(new Error(`systemctl --user ${action} failed: ${detail}`))
    }
    return {
      unitPath,
      outcome: action === 'restart' ? ('restarted' as const) : ('started' as const),
    }
  })
}

export function disableAndRemoveSystemdService(system: ServerSystem) {
  return Effect.gen(function* () {
    const paths = linuxInstallPaths(system)
    const unitExists = yield* system.exists(paths.systemdUnitPath)
    if (yield* detectSystemdUserManager(system)) {
      yield* system.exec('systemctl', ['--user', 'disable', '--now', SYSTEMD_SERVICE_NAME], {
        timeoutMs: SYSTEMCTL_LIFECYCLE_TIMEOUT_MS,
      })
    }
    if (unitExists) yield* system.removePath(paths.systemdUnitPath)
    yield* system.removePath(paths.desktopHostServiceScript)
    if (yield* detectSystemdUserManager(system)) {
      yield* system.exec('systemctl', ['--user', 'daemon-reload'])
    }
    return unitExists
  })
}
