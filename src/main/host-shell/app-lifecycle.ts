import type { AppLifecycleShape, ShellCommandLineShape } from '../ports/desktop-shell/app-lifecycle'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The build identity Host code reads: the version, whether this is an installed build, and the
 * process's switches. The desktop app binds Electron's `AppLifecycle`; the standalone Host binds
 * `nodeBuildIdentity` (`adapters/node/node-build-identity.ts`).
 */
export type HostAppLifecycleShape = Pick<AppLifecycleShape, 'version' | 'isPackaged'> & {
  readonly commandLine: Pick<ShellCommandLineShape, 'hasSwitch' | 'getSwitchValue'>
}

const slot = hostShellSlot(
  'build identity',
  hasFunctions<HostAppLifecycleShape>('version', 'isPackaged'),
)

export const bindHostAppLifecycle = slot.bind

export const appLifecycle: HostAppLifecycleShape = {
  version: () => slot.current().version(),
  isPackaged: () => slot.current().isPackaged(),
  commandLine: {
    hasSwitch: (name) => slot.current().commandLine.hasSwitch(name),
    getSwitchValue: (name) => slot.current().commandLine.getSwitchValue(name),
  },
}
