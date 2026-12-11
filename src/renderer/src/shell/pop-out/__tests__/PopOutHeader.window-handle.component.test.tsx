import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setWindowSize } from '@/test-utils/fake-panel-layout'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { PopOutHeader } from '../PopOutHeader'
import {
  BRANCH,
  catalogSession,
  offerSummary,
  SESSION,
  showSession,
  startPopOutHeader,
} from './pop-out-header.test-harness'

const TITLE = 'Old title'

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

let ipc: ReturnType<typeof startPopOutHeader>

/** A Queen with Running Workers, so the header has its Hive line. */
function queenSession() {
  return catalogSession({
    title: TITLE,
    lineage: {
      role: 'queen',
      agentDefinitionName: 'lead',
      runningWorkerCount: 3,
      directWorkerCount: 3,
      activeDirectWorkerCount: 3,
    },
  })
}

async function renderHeader() {
  const view = await renderInMemoryRouter(
    <PopOutHeader sessionId={SESSION} />,
    `/sessions/${SESSION}`,
  )
  await showSession(TITLE)
  return view
}

function header() {
  const element = document.querySelector('[data-pop-out-header]')
  if (!element) throw new Error('no pop-out header')
  return element
}

function titleButton() {
  return screen.getByRole('button', { name: TITLE })
}

beforeEach(() => {
  ipc = startPopOutHeader(bridge, [queenSession()])
})

afterEach(() => {
  setWindowSize(1024, 768)
})

describe('the pop-out header is its window handle', () => {
  // At 420px a truncated title filled nearly all the bar between the traffic lights and Return to
  // app, and kept out of the drag region, it left a few small places to drag the window by.
  it('drags the window from everything in it but its controls', async () => {
    setWindowSize(1200, 800)
    await renderHeader()
    offerSummary()

    expect(header()).toHaveClass('drag-region')
    for (const text of [TITLE, `/ ${BRANCH}`, 'openwaggle', 'Queen', 'lead']) {
      expect(screen.getByText(text).closest('.no-drag')).toBeNull()
    }
    const outOfDrag = [...header().querySelectorAll('.no-drag')].map(
      (element) => element.getAttribute('aria-label') ?? element.textContent,
    )
    expect(outOfDrag).toEqual([
      '3 Workers running, open Hive panel',
      expect.stringMatching(/Session Summary$/u),
      'Return to app',
    ])
  })

  it('takes no rename from a double-click on the title, which drags the window', async () => {
    setWindowSize(420, 600)
    await renderHeader()

    fireEvent.doubleClick(titleButton())

    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('renames from the keyboard, its field out of the drag region while it edits', async () => {
    setWindowSize(420, 600)
    await renderHeader()

    titleButton().focus()
    fireEvent.keyDown(titleButton(), { key: 'Enter' })
    const field = screen.getByRole('textbox')
    expect(field).toHaveClass('no-drag')
    fireEvent.change(field, { target: { value: 'New title' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    await waitFor(() =>
      expect(ipc.updateSessionTitle).toHaveBeenCalledExactlyOnceWith(SESSION, 'New title'),
    )
  })

  it('promises no double-click in the title hints', async () => {
    setWindowSize(420, 600)
    await renderHeader()

    expect(titleButton()).toHaveAttribute('title', TITLE)
    expect(titleButton()).toHaveAttribute('aria-description', 'Press Enter to rename')
  })
})
