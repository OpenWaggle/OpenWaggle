import { matchBy } from '@diegogbrisa/ts-match'
import type { DesktopBrowserOperation } from '@shared/types/desktop-browser-service'
import type { DesktopServiceCommand } from '@shared/types/desktop-service'

/** How a failed desktop command names itself to the agent: "Click failed: <reason>" (#581). */
const BROWSER_OPERATION_LABELS = {
  status: 'Browser preview status',
  open: 'Open',
  navigate: 'Navigate',
  resize: 'Resize',
  setAppearance: 'Set appearance',
  snapshot: 'Snapshot',
  click: 'Click',
  type: 'Type',
  press: 'Key press',
  scroll: 'Scroll',
  evaluate: 'Evaluate',
  waitFor: 'Wait',
  startRecording: 'Start recording',
  stopRecording: 'Stop recording',
  inspectOwner: 'Inspect Session browser previews',
  deleteOwner: 'Close Session browser previews',
} as const satisfies Record<DesktopBrowserOperation | 'inspectOwner' | 'deleteOwner', string>

export function desktopCommandLabel(command: DesktopServiceCommand) {
  return matchBy(command, 'service')
    .with('browser', ({ operation }) => BROWSER_OPERATION_LABELS[operation])
    .with('fence', () => 'Desktop mutation fence')
    .exhaustive()
}
