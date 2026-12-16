/**
 * Fills `DBUS_SESSION_BUS_ADDRESS` on Linux from the user's runtime directory when the launch
 * environment lacks it, as the login-shell hydration does. It is synchronous and imports nothing,
 * so the boot shim and the Session Host apply it before Electron is ready: Electron's
 * `safeStorage` picks and reaches its Linux secret store from the process environment, and the
 * Host used to inherit this value from a GUI that hydrated before launching it.
 */
export interface LinuxSessionBusEnvironmentInput {
  readonly platform: NodeJS.Platform
  readonly uid?: number
  readonly exists: (path: string) => boolean
}

/** The session bus variables of the environment map being filled. */
interface SessionBusEnvironment {
  DBUS_SESSION_BUS_ADDRESS?: string
  readonly XDG_RUNTIME_DIR?: string
}

/** Where the user's session bus socket may be, in the order `fillLinuxSessionBusAddress` tries. */
export function linuxSessionBusPaths(env: SessionBusEnvironment, uid: number | undefined) {
  const runtimeDirectories = [env.XDG_RUNTIME_DIR?.trim()]
  if (uid !== undefined) runtimeDirectories.push(`/run/user/${uid}`)
  return runtimeDirectories
    .filter((directory): directory is string => Boolean(directory))
    .map((directory) => `${directory.replace(/\/+$/u, '')}/bus`)
}

export function fillLinuxSessionBusAddress(
  env: SessionBusEnvironment,
  input: LinuxSessionBusEnvironmentInput,
) {
  if (input.platform !== 'linux' || env.DBUS_SESSION_BUS_ADDRESS?.trim()) return
  const busPath = linuxSessionBusPaths(env, input.uid).find((path) => input.exists(path))
  if (busPath !== undefined) env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${busPath}`
}
