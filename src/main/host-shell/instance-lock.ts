import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The lock that keeps a pre-Host desktop app from writing the legacy Session store while the Host
 * moves it (`legacy-session-writer-fence.ts`). The desktop app binds Electron's single-instance
 * lock; the standalone Host binds `nodeDesktopInstanceLock`, a lock file that also refuses while a
 * desktop app holds Chromium's own singleton lock.
 */
export interface HostInstanceLockShape {
  readonly hasSingleInstanceLock: () => boolean | Promise<boolean>
  readonly requestSingleInstanceLock: () => boolean | Promise<boolean>
  readonly releaseSingleInstanceLock: () => void | Promise<void>
}

const slot = hostShellSlot(
  'desktop instance lock',
  hasFunctions<HostInstanceLockShape>(
    'hasSingleInstanceLock',
    'requestSingleInstanceLock',
    'releaseSingleInstanceLock',
  ),
)

export const bindHostInstanceLock = slot.bind

export const desktopInstanceLock: HostInstanceLockShape = {
  hasSingleInstanceLock: () => slot.current().hasSingleInstanceLock(),
  requestSingleInstanceLock: () => slot.current().requestSingleInstanceLock(),
  releaseSingleInstanceLock: () => slot.current().releaseSingleInstanceLock(),
}
