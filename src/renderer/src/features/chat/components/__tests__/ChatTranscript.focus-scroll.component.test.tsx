import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../ChatRowRenderer', () => ({
  ChatRowRenderer: () => <div />,
}))

vi.mock('../WelcomeScreen', () => ({
  WelcomeScreen: () => <div>welcome</div>,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    registerExtensionFrame: vi.fn(() => Promise.resolve({ frameUrl: '', registrationId: '' })),
    unregisterExtensionFrame: vi.fn(() => Promise.resolve(undefined)),
  }),
}))

import { ChatTranscript } from '../ChatTranscript'
import { installLayout, ownSessionSection, turns } from './transcript-layout.test-harness'

/*
 * In a short chat an opened card can take the transcript's whole height (`globals.css`), and the
 * transcript takes its minimum back as keyboard focus moves into it. The browser scrolls to the
 * focused control in that same frame, so its scroll arrives with the viewport resized, as the
 * browser's clamp to a passing end does. Found by the layout check in a 420 x 400 pop-out: the
 * transcript went back to its end and hid the control Tab had just reached.
 */
let layout: ReturnType<typeof installLayout>

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  localStorage.clear()
  layout = installLayout()
})

afterEach(() => {
  layout.restore()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps a control focused in a transcript that takes its height back, rather than its end', () => {
  layout.setClientHeight(0)
  render(<ChatTranscript section={ownSessionSection(turns(10))} />)
  act(() => layout.flushScroll())
  expect(layout.mode()).toBe('following')
  const row = document.querySelector('[data-transcript-row-key="message:u8"]')
  if (!row) throw new Error('no row for the eighth prompt')

  // Rows are 100px: the eighth prompt starts 1,400px down, and the end is at 2,000 - 72.
  layout.setClientHeight(72)
  act(() => layout.focusScroll(row, -528))

  expect(layout.mode()).toBe('anchored:message:u8')
  expect(layout.rowTop('message:u8')).toBe(0)
})
