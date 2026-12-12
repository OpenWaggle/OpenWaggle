import { SessionId } from '@shared/types/brand'
import { act } from '@testing-library/react'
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
const ipc = vi.hoisted(() => ({
  returnSessionPopOut: vi.fn(async (_request: object) => ({ sessionId: null })),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const POPPED_OUT = SessionId('popped-out')

function Probe() {
  usePopOutRightPanel(POPPED_OUT)
  return null
}

let unmount: () => void = () => undefined

/** One control at a time: a Return still on its way takes a second one as the same Return. */
async function ask(open: () => unknown) {
  await act(async () => {
    open()
  })
}

beforeEach(async () => {
  ipc.returnSessionPopOut.mockClear()
  const view = await renderInMemoryRouter(<Probe />, `/sessions/${POPPED_OUT}?branch=b`)
  unmount = view.unmount
})
afterEach(() => unmount())

it('gives the Session back with the surface, the panel or the Terminal it asked for', async () => {
  await ask(() => toggleRightPanelSurface('hive'))
  await ask(() => showRightPanelSurface('scheduled-tasks'))
  await ask(() => toggleRightPanel())
  await ask(() => expect(toggleTerminalElsewhere()).toBe(true))

  const back = (reveal: object) => [{ sessionId: POPPED_OUT, search: '?branch=b', reveal }]
  expect(ipc.returnSessionPopOut.mock.calls).toEqual([
    back({ kind: 'surface', surface: 'hive' }),
    back({ kind: 'surface', surface: 'scheduled-tasks' }),
    back({ kind: 'panel' }),
    back({ kind: 'terminal' }),
  ])
})

it('closes nothing, and leaves the Terminal toggle to the window once it unmounts', async () => {
  await ask(() => closeRightPanel())
  expect(ipc.returnSessionPopOut).not.toHaveBeenCalled()

  unmount()
  expect(hasRightPanelController()).toBe(false)
  expect(toggleTerminalElsewhere()).toBe(false)
})
