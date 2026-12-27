import fs from 'node:fs/promises'
import path from 'node:path'
import { type QaLease, releaseQaLease } from './electron-qa-lease'

/** The QA app's home inside its profile, removed with it. */
const QA_HOME_DIRECTORY = 'qa-home'

export function qaHome(lease: Pick<QaLease, 'metadata'>) {
  const home = path.join(lease.metadata.profilePath, QA_HOME_DIRECTORY)
  return {
    home,
    piAgentDir: path.join(home, '.pi', 'agent'),
    windowsRoamingDir: path.join(home, 'AppData', 'Roaming'),
  }
}

/**
 * Creates the QA home, which tools the app starts expect to exist. On Windows it needs
 * `AppData\Roaming` too: the app's compile cache creates `AppData\Local` there, and Electron exits
 * with code 3 when it resolves its default `userData` in a home that has only `Local`. It runs
 * before the launcher's cleanup is armed, so a failure releases the lease, and its profile, itself.
 */
export async function prepareQaHome(
  lease: QaLease,
  dependencies: {
    readonly makeDirectory: (directory: string) => Promise<unknown>
    readonly release: (lease: QaLease) => Promise<void>
  } = {
    makeDirectory: (directory) => fs.mkdir(directory, { recursive: true }),
    release: releaseQaLease,
  },
  platform: NodeJS.Platform = process.platform,
) {
  const home = qaHome(lease)
  try {
    await dependencies.makeDirectory(home.piAgentDir)
    if (platform === 'win32') await dependencies.makeDirectory(home.windowsRoamingDir)
  } catch (error) {
    await dependencies.release(lease)
    throw error
  }
}
