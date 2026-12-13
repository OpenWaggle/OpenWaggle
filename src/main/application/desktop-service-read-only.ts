import { matchBy } from '@diegogbrisa/ts-match'
import type { DesktopBrowserOperation } from '@shared/types/desktop-browser-service'
import type { DesktopServiceCommand } from '@shared/types/desktop-service'

/**
 * Desktop operations that change nothing on the desktop. When one fails or is interrupted nothing
 * may have happened, so its failure is definite; any other failure leaves the desktop uncertain.
 * `evaluate` runs page code that can change the page, so it is not a read.
 */
const READ_ONLY_BROWSER_OPERATIONS = {
  status: true,
  snapshot: true,
  waitFor: true,
  open: false,
  navigate: false,
  resize: false,
  setAppearance: false,
  click: false,
  type: false,
  press: false,
  scroll: false,
  evaluate: false,
  startRecording: false,
  stopRecording: false,
  inspectOwner: true,
  deleteOwner: false,
} as const satisfies Record<DesktopBrowserOperation | 'inspectOwner' | 'deleteOwner', boolean>

export function isReadOnlyDesktopCommand(command: DesktopServiceCommand) {
  return matchBy(command, 'service')
    .with('browser', ({ operation }) => READ_ONLY_BROWSER_OPERATIONS[operation])
    .with('fence', () => false)
    .exhaustive()
}
