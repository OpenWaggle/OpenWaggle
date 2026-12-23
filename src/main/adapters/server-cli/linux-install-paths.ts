import { DESKTOP_HOST_SERVICE_SCRIPT_NAME, SYSTEMD_SERVICE_NAME } from './systemd-unit-render'

/**
 * The files the install script and `openwaggle setup` put on Linux, which `openwaggle uninstall`
 * removes (ADR 0095). The install script writes the desktop entry to ~/.local/share whatever
 * XDG_DATA_HOME says, so uninstall looks there and in XDG_DATA_HOME.
 */
export interface LinuxInstallPaths {
  readonly appDir: string
  readonly appImagePath: string
  readonly appImageVersionPath: string
  /** The install script's entry in ~/.local/share, then the XDG_DATA_HOME one when it differs. */
  readonly desktopEntryPaths: readonly string[]
  readonly hostRoot: string
  readonly standaloneCurrentLauncher: string
  readonly desktopHostServiceScript: string
  readonly cliShimPath: string
  readonly systemdUnitDir: string
  readonly systemdUnitPath: string
}

export function linuxInstallPaths(system: {
  readonly homeDir: string
  readonly xdgConfigHome: string
  readonly xdgDataHome: string
  readonly join: (...parts: readonly string[]) => string
}) {
  const appDir = system.join(system.homeDir, '.local', 'lib', 'openwaggle')
  const hostRoot = system.join(appDir, 'host')
  const systemdUnitDir = system.join(system.xdgConfigHome, 'systemd', 'user')
  const desktopEntryIn = (dataHome: string) =>
    system.join(dataHome, 'applications', 'openwaggle.desktop')
  return {
    appDir,
    appImagePath: system.join(appDir, 'OpenWaggle.AppImage'),
    appImageVersionPath: system.join(appDir, 'version'),
    desktopEntryPaths: [
      ...new Set([
        desktopEntryIn(system.join(system.homeDir, '.local', 'share')),
        desktopEntryIn(system.xdgDataHome),
      ]),
    ],
    hostRoot,
    standaloneCurrentLauncher: system.join(hostRoot, 'current', 'bin', 'openwaggle'),
    desktopHostServiceScript: system.join(appDir, DESKTOP_HOST_SERVICE_SCRIPT_NAME),
    cliShimPath: system.join(system.homeDir, '.local', 'bin', 'openwaggle'),
    systemdUnitDir,
    systemdUnitPath: system.join(systemdUnitDir, SYSTEMD_SERVICE_NAME),
  } satisfies LinuxInstallPaths
}
