import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'

vi.mock('../ChatRowRenderer', () => ({ ChatRowRenderer: () => <div /> }))
vi.mock('../WelcomeScreen', () => ({ WelcomeScreen: () => <div>welcome</div> }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({}),
}))
vi.mock('@/features/extensions', () => ({ ExtensionAgentLoopSurface: () => null }))

import { stubMotionPreference } from '../../lib/__tests__/prompt-rail-dom.fixtures'
import { ChatTranscript } from '../ChatTranscript'
import { installLayout, ownSessionSection, turns } from './transcript-layout.test-harness'

/*
 * Regression: the viewport's and the prompt rail's ResizeObservers watched the content column,
 * which holds the end space the viewport writes from its own observer's callback. A box changed in
 * a callback is reported again in that frame, and Chromium logged "ResizeObserver loop completed
 * with undelivered notifications" while every reply grew into the space a sent turn holds.
 */
let layout: ReturnType<typeof installLayout>
const watched: Element[] = []

beforeAll(async () => {
  await import('../TranscriptPromptRail')
}, COLD_IMPORT_TIMEOUT_MS)

beforeEach(() => {
  watched.length = 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(target: Element) {
        watched.push(target)
      }
      unobserve() {}
      disconnect() {}
    },
  )
  stubMotionPreference(true)
  localStorage.clear()
  // A gutter wide enough for the prompt rail, so its observer is attached too.
  layout = installLayout({ rowLeft: 48 })
})

afterEach(() => {
  layout.restore()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('watches the rows and the scroller, never a box around the end space', async () => {
  render(<ChatTranscript section={ownSessionSection(turns(4))} />)
  await act(async () => {})
  expect(screen.getByRole('navigation', { name: 'User messages' })).toBeInTheDocument()

  const scroller = screen.getByRole('log')
  const endSpace = document.querySelector('[data-transcript-end-space]')
  const row = document.querySelector('[data-transcript-row-key]')
  if (!endSpace || !row) throw new Error('transcript not rendered')
  const boxes = watched.filter((target) => target !== scroller)
  // The scroller holds the end space too, but a scroll viewport's box does not follow what it
  // scrolls. Both observers watch the rows beside it.
  expect(boxes.length).toBeGreaterThanOrEqual(2)
  expect(boxes.every((target) => target.contains(row) && !target.contains(endSpace))).toBe(true)
})
