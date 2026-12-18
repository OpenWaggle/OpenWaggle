import type { AppPathsShape } from '../ports/desktop-shell/app-paths'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * Where Host code keeps its files: the Host state root (`userData`), its log directory and the
 * install root. The desktop app binds Electron's `AppPaths`; the standalone Host binds
 * `hostStateRootPaths` (`adapters/node/node-host-state-root.ts`), which resolves the same
 * directories Electron does, so a Host the app starts and one the CLI starts share one profile.
 */
export type HostAppPathsShape = Pick<AppPathsShape, 'userData' | 'logs' | 'appRoot'>

const slot = hostShellSlot(
  'app paths',
  hasFunctions<HostAppPathsShape>('userData', 'logs', 'appRoot'),
)

export const bindHostAppPaths = slot.bind

export const appPaths: HostAppPathsShape = {
  userData: () => slot.current().userData(),
  logs: () => slot.current().logs(),
  appRoot: () => slot.current().appRoot(),
}
