import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  closeRightPanel,
  hasRightPanelController,
  showRightPanelSurface,
  toggleRightPanel,
  toggleRightPanelSurface,
  toggleTerminalElsewhere,
} from '@/shared/lib/right-panel-surfaces'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { usePopOutRightPanel } from '../usePopOutRightPanel'

/*
 * The pop-out has no Right panel and no Terminal. A control that opens one without navigating (the
 * running-Workers link, the Summary's Hive, Scheduled and terminal items) gives the Session back to
 * the main window with what it asked for, instead of reaching no controller.
 */
const returned = vi.hoisted(() => vi.fn())

vi.mock('@/features/session-pop-out/lib', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  returnPoppedOutSession: returned,
}))

const POPPED_OUT = SessionId('popped-out')

function Probe() {
  usePopOutRightPanel(POPPED_OUT)
  return null
}

let unmount: () => void = () => undefined

beforeEach(async () => {
  returned.mockClear()
  const view = await renderInMemoryRouter(<Probe />, `/sessions/${POPPED_OUT}?branch=b`)
  unmount = view.unmount
})
afterEach(() => unmount())

it('gives the Session back with the surface, the panel or the Terminal it asked for', () => {
  toggleRightPanelSurface('hive')
  showRightPanelSurface('scheduled-tasks')
  toggleRightPanel()
  expect(toggleTerminalElsewhere()).toBe(true)

  expect(returned.mock.calls).toEqual([
    [POPPED_OUT, '?branch=b', { kind: 'surface', surface: 'hive' }],
    [POPPED_OUT, '?branch=b', { kind: 'surface', surface: 'scheduled-tasks' }],
    [POPPED_OUT, '?branch=b', { kind: 'panel' }],
    [POPPED_OUT, '?branch=b', { kind: 'terminal' }],
  ])
})

it('closes nothing, and leaves the Terminal toggle to the window once it unmounts', () => {
  closeRightPanel()
  expect(returned).not.toHaveBeenCalled()

  unmount()
  expect(hasRightPanelController()).toBe(false)
  expect(toggleTerminalElsewhere()).toBe(false)
})
