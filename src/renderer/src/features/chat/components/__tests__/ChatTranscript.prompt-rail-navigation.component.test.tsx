import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'

vi.mock('../ChatRowRenderer', () => ({ ChatRowRenderer: () => <div /> }))
vi.mock('../WelcomeScreen', () => ({ WelcomeScreen: () => <div>welcome</div> }))
vi.mock('@/shared/lib/ipc', () => ({ api: {} }))
vi.mock('@/features/extensions', () => ({ ExtensionAgentLoopSurface: () => null }))

import { stubMotionPreference } from '../../lib/__tests__/prompt-rail-dom.fixtures'
import type { ChatTranscriptSectionState } from '../../model'
import { ChatTranscript } from '../ChatTranscript'
import {
  installLayout,
  ownSessionSection as section,
  turns,
} from './transcript-layout.test-harness'

/** Where the conversation frame must start for the rail to fit beside it. */
const GUTTER = 48

/**
 * A press on a prompt rail marker moving the real transcript (ADR 0075). jsdom has no smooth
 * scrolling: `glideBy`, `finishGlide` and `wheelScroll` are the browser's part.
 *
 * Every row is 100px tall in a 500px viewport, read from the live end: six turns end at scrollTop
 * 700, ten at 1500.
 */
describe('ChatTranscript prompt rail navigation', () => {
  let layout: ReturnType<typeof installLayout>

  // The rail is a lazy chunk: loaded once here, so a press is not just early.
  beforeAll(async () => {
    await import('../TranscriptPromptRail')
  }, COLD_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    stubMotionPreference(false)
    localStorage.clear()
    layout = installLayout({ rowLeft: GUTTER })
  })

  afterEach(() => {
    layout.restore()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function renderTranscript(state: ChatTranscriptSectionState) {
    const view = render(<ChatTranscript section={state} />)
    // Lets the lazy rail resolve and read the layout.
    await act(async () => {})
    return view
  }

  const press = (index: number) => {
    const markers = within(screen.getByRole('navigation', { name: 'User messages' }))
    fireEvent.click(markers.getAllByRole('button')[index] ?? document.body, { detail: 0 })
  }

  describe('a press on a marker within one viewport', () => {
    it('glides to the prompt, however small the browser’s first step (issue 591)', async () => {
      await renderTranscript(section(turns(6)))

      // u4 is 100px above the viewport top and lands 24px below it.
      press(3)
      expect(layout.glideLeft).toBe(-124)
      // Under a pixel: the controller took such a step for the echo of its own last write.
      act(() => layout.glideBy(-0.6))

      expect(layout.scrollTop).toBe(699.4)
      act(() => layout.finishGlide())
      expect(layout.rowTop('message:u4')).toBe(24)
      expect(layout.mode()).toBe('anchored:message:u4')
    })

    it('goes to the second of two markers pressed one after the other', async () => {
      await renderTranscript(section(turns(6)))
      press(3)
      act(() => layout.glideBy(-60))

      // u3 is 240px above the viewport top by now.
      press(2)
      expect(layout.glideLeft).toBe(-264)
      act(() => layout.glideBy(-0.4))
      act(() => layout.finishGlide())

      expect(layout.rowTop('message:u3')).toBe(24)
      expect(layout.mode()).toBe('anchored:message:u3')
    })

    it('follows the live end again after a glide that ends there', async () => {
      await renderTranscript(section(turns(6)))
      press(3)
      act(() => layout.finishGlide())

      // u6 cannot reach the top: 124px of content is left below the viewport.
      press(5)
      expect(layout.glideLeft).toBe(124)
      act(() => layout.glideBy(0.5))
      expect(layout.mode()).toBe('anchored:message:u6')
      act(() => layout.finishGlide())

      expect(layout.distanceToBottom()).toBe(0)
      expect(layout.mode()).toBe('following')
    })

    it('goes to a far marker pressed during the glide, whatever the browser still scrolled', async () => {
      await renderTranscript(section(turns(10)))
      // Ten turns end at scrollTop 1500: u7 is 300px above the viewport top.
      press(6)
      act(() => layout.glideBy(-60))

      // u3 is more than a viewport away: it is shown at once, 24px below the top.
      press(2)
      expect(layout.scrollTop).toBe(376)
      // The write stops the smooth scroll at the browser's next frame, which it still ran.
      act(() => layout.glideBy(-30))

      expect(layout.rowTop('message:u3')).toBe(24)
      expect(layout.mode()).toBe('anchored:message:u3')
    })

    it('is not stopped by the end of a scroll made before the press', async () => {
      await renderTranscript(section(turns(6)))
      press(3)

      // The last write that followed the live end reports its end a frame after it.
      fireEvent(screen.getByRole('log'), new Event('scrollend'))
      act(() => layout.glideBy(-0.6))

      expect(layout.scrollTop).toBe(699.4)
      act(() => layout.finishGlide())
      expect(layout.rowTop('message:u4')).toBe(24)
    })

    it.each(['ArrowDown', 'PageDown', 'End', ' '])(
      'leaves the view to a reader who presses %j, which scrolls down, during the glide',
      async (key) => {
        await renderTranscript(section(turns(6)))
        press(3)
        act(() => layout.glideBy(-60))

        fireEvent.keyDown(screen.getByRole('log'), { key })
        // The browser scrolls for the key, back to the live end, where the reader follows again.
        act(() => layout.glideBy(60))

        expect(layout.distanceToBottom()).toBe(0)
        expect(layout.mode()).toBe('following')
      },
    )

    it('goes on under a wheel that does not scroll the transcript up or down', async () => {
      await renderTranscript(section(turns(6)))
      press(3)

      fireEvent.wheel(screen.getByRole('log'), { deltaX: 40, deltaY: 0 })
      act(() => layout.glideBy(-0.6))

      expect(layout.scrollTop).toBe(699.4)
      act(() => layout.finishGlide())
      expect(layout.rowTop('message:u4')).toBe(24)
    })

    it('leaves a wheel up to the reader as the glide leaves the live end', async () => {
      await renderTranscript(section(turns(6)))
      press(3)
      act(() => layout.glideBy(-20))

      // 50px above the live end: measured from where the wheel left the view, it is no move up.
      act(() => layout.wheelScroll(-30))

      expect(layout.scrollTop).toBe(650)
      expect(layout.mode()).toBe('anchored:message:u4')
    })

    it('leaves the view to a reader who scrolls during the glide', async () => {
      await renderTranscript(section(turns(6)))
      press(3)
      act(() => layout.glideBy(-60))

      act(() => layout.userScroll(-300))

      expect(layout.scrollTop).toBe(340)
      expect(layout.mode()).toBe('anchored:message:a2')
    })
  })

  describe('a row shown at once', () => {
    it('is the reader’s again at a wheel, whose scroll the browser has made already', async () => {
      await renderTranscript(section(turns(10)))
      // u3 is more than a viewport above the live end: shown at once, at scrollTop 376.
      press(2)

      act(() => layout.wheelScroll(-60))

      expect(layout.scrollTop).toBe(316)
      expect(layout.mode()).toBe('anchored:message:a2')
    })

    it('is held when it had to be mounted first', async () => {
      await renderTranscript(section(turns(200)))
      expect(layout.rowTop('message:u3')).toBeNull()
      press(2)
      act(() => layout.flushScroll())

      // What a smooth scroll still ran before the write stopped it.
      act(() => layout.glideBy(-30))

      expect(layout.rowTop('message:u3')).toBe(24)
      expect(layout.mode()).toBe('anchored:message:u3')
    })
  })
})
