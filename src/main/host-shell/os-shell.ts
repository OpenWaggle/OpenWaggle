import type { OsShellShape } from '../ports/desktop-shell/os-shell'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * Moving a file or a Chat folder to the trash. The desktop app binds Electron's `shell.trashItem`;
 * the standalone Host binds `nodeHostTrash` (`adapters/node/node-host-trash.ts`).
 */
export type HostOsShellShape = Pick<OsShellShape, 'trashItem'>

const slot = hostShellSlot('trash', hasFunctions<HostOsShellShape>('trashItem'))

export const bindHostOsShell = slot.bind

export const osShell: HostOsShellShape = {
  trashItem: (targetPath) => slot.current().trashItem(targetPath),
}
