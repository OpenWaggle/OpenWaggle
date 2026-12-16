import fs from 'node:fs/promises'
import { recoverStaleQaLease } from './electron-qa-lease'
import { stopElectronQaProcessGroup } from './electron-qa-process'
import { stopElectronQaSessionHost } from './electron-qa-shutdown'

interface QaReapDependencies {
  readonly stopElectron: (pid: number) => Promise<void>
  readonly profileExists: (profilePath: string) => Promise<boolean>
  readonly stopSessionHost: (profilePath: string) => Promise<void>
  readonly recoverLease: (leaseDirectory: string, abandonedProfilePath: string) => Promise<void>
}

const defaultDependencies: QaReapDependencies = {
  stopElectron: stopElectronQaProcessGroup,
  profileExists: (profilePath) =>
    fs.stat(profilePath).then(
      () => true,
      () => false,
    ),
  stopSessionHost: (profilePath) => stopElectronQaSessionHost(profilePath),
  recoverLease: recoverStaleQaLease,
}

/**
 * Clears what a launcher that died without its own shutdown left running: the Electron app, the
 * detached Session Host, the profile and the lease. A launcher killed with SIGKILL, as an agent
 * shell's timeout kills its process group, runs no handler, and its app is in another process
 * group, so nothing else stops it. Every step runs even when an earlier one fails, and the Host
 * goes after Electron, which would start a new Host for the one that stopped. `electronPid` is
 * absent when the caller only has the lease. The caller must know the lease is abandoned: it is
 * removed even when its launcher's PID is alive, since that PID may be another process by now.
 */
export async function reapQaApp(
  input: {
    readonly leaseDirectory: string
    readonly profilePath: string
    readonly electronPid?: number
  },
  dependencies: QaReapDependencies = defaultDependencies,
) {
  const { electronPid, leaseDirectory, profilePath } = input
  const steps = [
    async () => {
      if (electronPid !== undefined) await dependencies.stopElectron(electronPid)
    },
    async () => {
      // Stopping a Host needs its profile; a launcher that got as far as removing it left none.
      if (await dependencies.profileExists(profilePath)) {
        await dependencies.stopSessionHost(profilePath)
      }
    },
    // The caller found this lease abandoned; the profile path names it, so a lease another
    // launcher took meanwhile is left alone.
    () => dependencies.recoverLease(leaseDirectory, profilePath),
  ]
  const errors: unknown[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Electron QA cleanup failed.')
}
