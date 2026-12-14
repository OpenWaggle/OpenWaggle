import { desktopInstanceLock } from '../host-shell/instance-lock'

/** Electron's single-instance lock answers at once; the Host's lock file answers later. */
interface DesktopInstanceLock {
  readonly hasSingleInstanceLock: () => boolean | Promise<boolean>
  readonly requestSingleInstanceLock: () => boolean | Promise<boolean>
  readonly releaseSingleInstanceLock: () => void | Promise<void>
}

export async function withLegacySessionWriterFence<T>(
  operation: () => Promise<T>,
  lock: DesktopInstanceLock = desktopInstanceLock,
) {
  const alreadyOwned = await lock.hasSingleInstanceLock()
  if (!alreadyOwned && !(await lock.requestSingleInstanceLock())) {
    throw new Error(
      'Session Host migration requires exclusive desktop ownership. Close the running OpenWaggle window and retry.',
    )
  }
  try {
    return await operation()
  } finally {
    if (!alreadyOwned) await lock.releaseSingleInstanceLock()
  }
}
