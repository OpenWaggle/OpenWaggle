/**
 * The profile's file work that has to be done before Electron is ready, and so synchronously: the
 * main bundle reads and writes files through the asynchronous platform services (ADR 0083), which
 * cannot finish before Chromium opens its profile. The main bundle calls it where it places the
 * profile (`configureAppStoragePaths`, `env.ts`), before Electron is ready. It lives with the boot
 * shim, which owns `node:fs`, but the shim itself does not run it: every launch reads the shim
 * before the compile cache exists, so it holds only what must run before the main bundle loads.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fillLinuxSessionBusAddress } from '../linux-session-bus-environment'

/** Chromium's own profile (`sessionData`) under OpenWaggle's (`userData`). */
export const SESSION_DATA_DIRECTORY_NAME = 'session-data'

const CHROMIUM_DIPS_BASENAME = 'DIPS'
const CHROMIUM_DIPS_SIDE_SUFFIXES = ['', '-wal', '-shm'] as const
const CHROMIUM_DIPS_REPAIR_MARKER_FILENAME = '.openwaggle-dips-repair-v1'

/** Removes Chromium's DIPS database once per profile; a versioned marker records the repair. */
function repairChromiumDipsDatabaseOnce(sessionDataPath: string) {
  const repairMarkerPath = join(sessionDataPath, CHROMIUM_DIPS_REPAIR_MARKER_FILENAME)
  if (existsSync(repairMarkerPath)) return
  const chromiumDipsPaths = CHROMIUM_DIPS_SIDE_SUFFIXES.map((suffix) =>
    join(sessionDataPath, `${CHROMIUM_DIPS_BASENAME}${suffix}`),
  )
  for (const chromiumDipsPath of chromiumDipsPaths) rmSync(chromiumDipsPath, { force: true })
  // Versioned marker: this is a one-time profile repair, not a per-launch reset.
  writeFileSync(repairMarkerPath, `${CHROMIUM_DIPS_REPAIR_MARKER_FILENAME}\n`)
}

/**
 * Creates the profile and Chromium's profile under it, and repairs Chromium's DIPS database once,
 * before Chromium opens it. `userDataPath` is the one `configureAppStoragePaths` sets: the
 * `OPENWAGGLE_USER_DATA_DIR` override, else Electron's default. With `required` (a command, the
 * Session Host), a profile folder that cannot be made fails the start at once with Node's error
 * for it (`EACCES: permission denied, mkdir '…'`), as before ADR 0083. Without it (the desktop
 * window), a profile that cannot be created fails where it is first used, with that operation's
 * error. The DIPS repair is best effort either way.
 */
export function prepareProfileDirectories(
  userDataPath: () => string,
  options: { readonly required?: boolean } = {},
) {
  let sessionDataPath: string
  try {
    const profile = userDataPath()
    sessionDataPath = join(profile, SESSION_DATA_DIRECTORY_NAME)
    // The profile first, then Chromium's under it, so a failure names the folder main named.
    mkdirSync(profile, { recursive: true })
    mkdirSync(sessionDataPath, { recursive: true })
  } catch (error) {
    // Electron's default may not resolve (#579), or the folder cannot be written.
    if (options.required) throw error
    return
  }
  try {
    repairChromiumDipsDatabaseOnce(sessionDataPath)
  } catch {
    // Not repaired, so no marker was written and the next launch tries again.
  }
}

/**
 * Fills a missing Linux session bus address in this process's `environment` before Electron is
 * ready: the Session Host's secret store reaches the bus through its own environment, which no
 * longer comes from a GUI that hydrated before launching it.
 */
export function installLinuxSessionBusEnvironment(environment: Record<string, string | undefined>) {
  fillLinuxSessionBusAddress(environment, {
    platform: process.platform,
    ...(process.getuid ? { uid: process.getuid() } : {}),
    exists: existsSync,
  })
}
