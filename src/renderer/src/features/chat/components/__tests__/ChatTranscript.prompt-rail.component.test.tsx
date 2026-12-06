import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'

vi.mock('../ChatRowRenderer', () => ({ ChatRowRenderer: () => <div /> }))
vi.mock('../WelcomeScreen', () => ({ WelcomeScreen: () => <div>welcome</div> }))
vi.mock('@/shared/lib/ipc', () => ({ api: {} }))
vi.mock('@/features/extensions', () => ({ ExtensionAgentLoopSurface: () => null }))

import {
  fileOnlyTreePreview,
  type PathNode,
  RAIL_SESSION_ID,
  windowedWorkspace,
} from '../../lib/__tests__/prompt-rail.fixtures'
import { stubMotionPreference } from '../../lib/__tests__/prompt-rail-dom.fixtures'
import { remoteTranscriptHistory } from '../../lib/transcript-remote-history'
import type { ChatTranscriptSectionState } from '../../model'
import { ChatTranscript } from '../ChatTranscript'
import {
  assistantMessage,
  installLayout,
  transcriptSection,
  userMessage,
} from './transcript-layout.test-harness'

/** Where the conversation frame must start for the rail to fit beside it. */
const GUTTER = 48
const RAIL = { name: 'User messages' }

/** `count` turns: prompts `u1`… each answered by `a1`…, every row 100px tall. */
function turns(count: number) {
  return Array.from({ length: count }, (_, index) => [
    userMessage(`u${String(index + 1)}`),
    assistantMessage(`a${String(index + 1)}`, false),
  ]).flat()
}

function pathNode(message: UIMessage) {
  const node: PathNode = [
    message.id,
    message.role === 'user' ? 'user_message' : 'assistant_message',
  ]
  return node
}

let sessions = 0

/** A Session of its own for each transcript: reading positions outlive a test, keyed by Session. */
function section(
  messages: readonly UIMessage[],
  overrides: Partial<ChatTranscriptSectionState> = {},
) {
  sessions += 1
  return transcriptSection(messages, {
    isLoading: false,
    activeSessionId: SessionId(`prompt-rail-${String(sessions)}`),
    ...overrides,
  })
}

/**
 * The prompt rail beside the real transcript (ADR 0075). The rail's own rules are tested on
 * `PromptRail`; these check that it reads the transcript's rows and moves its real viewport.
 */
describe('ChatTranscript prompt rail', () => {
  let layout: ReturnType<typeof installLayout>

  // The rail is a lazy chunk: loaded once here, so a test that expects no rail is not just early.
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
    // Reduced motion: jsdom has no smooth scrolling to wait for, so every jump lands at once.
    stubMotionPreference(true)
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

  const markers = () => within(screen.getByRole('navigation', RAIL)).getAllByRole('button')

  it('has one marker for each message the user wrote', async () => {
    const wake: UIMessage = {
      id: 'wake',
      role: 'user',
      parts: [{ type: 'text', content: 'Worker updates arrived' }],
      metadata: { hiveWake: true },
    }
    await renderTranscript(section([...turns(5), wake, assistantMessage('a-wake', false)]))

    // The Host's Hive wake notice is a user row the user did not write.
    expect(markers().map((marker) => marker.getAttribute('aria-label'))).toEqual([
      'Jump to user message 1',
      'Jump to user message 2',
      'Jump to user message 3',
      'Jump to user message 4',
      'Jump to user message 5',
    ])
  })

  it('is not shown for fewer than four prompts', async () => {
    await renderTranscript(section(turns(3)))

    expect(screen.queryByRole('navigation', RAIL)).not.toBeInTheDocument()
  })

  it('is not shown where the conversation leaves no gutter for it', async () => {
    layout.restore()
    layout = installLayout()

    await renderTranscript(section(turns(6)))

    expect(screen.queryByRole('navigation', RAIL)).not.toBeInTheDocument()
  })

  it('marks the turns in view as current', async () => {
    await renderTranscript(section(turns(6)))

    // Six 200px turns read from the live end of a 500px viewport: the last three.
    expect(markers().map((marker) => marker.getAttribute('aria-current'))).toEqual([
      null,
      null,
      null,
      'true',
      'true',
      'true',
    ])
  })

  it('previews the prompt and how its turn ended for the marker in focus', async () => {
    await renderTranscript(section(turns(6)))
    const marker = markers()[1]

    fireEvent.focus(marker ?? document.body)

    const preview = screen.getByRole('tooltip')
    expect(preview).toHaveTextContent('u2')
    expect(preview).toHaveTextContent('Looking')
    expect(marker).toHaveAccessibleDescription(/u2/)
  })

  it('brings the prompt of a pressed marker to the top of the transcript', async () => {
    await renderTranscript(section(turns(6)))

    fireEvent.click(markers()[1] ?? document.body, { detail: 0 })
    act(() => layout.flushScroll())

    expect(layout.rowTop('message:u2')).toBe(24)
    expect(layout.mode()).toBe('anchored:message:u2')
  })

  it('mounts the rows around a prompt outside the transcript window to go to it', async () => {
    await renderTranscript(section(turns(200)))
    expect(layout.rowTop('message:u3')).toBeNull()

    fireEvent.click(markers()[2] ?? document.body, { detail: 0 })
    act(() => layout.flushScroll())

    expect(layout.rowTop('message:u3')).toBe(24)
  })

  it('lists the prompts the Host still holds and reads back to one that is pressed', async () => {
    // Two turns the Host holds above the loaded window, then the five loaded ones.
    const path: PathNode[] = [
      ['old-1', 'user_message', 'the first prompt'],
      ['old-a1', 'assistant_message', 'the first answer'],
      ['old-2', 'user_message', 'the second prompt'],
      ['old-a2', 'assistant_message', 'the second answer'],
      ...turns(5).map(pathNode),
    ]
    const loadThrough = vi.fn(() => Promise.resolve())
    const remoteHistory = remoteTranscriptHistory({
      workspace: windowedWorkspace(path, 4),
      sessionId: RAIL_SESSION_ID,
      loadEarlier: () => Promise.resolve(),
      loadThrough,
    })
    await renderTranscript(section(turns(5), { remoteHistory }))
    expect(markers()).toHaveLength(7)

    fireEvent.focus(markers()[0] ?? document.body)
    expect(screen.getByRole('tooltip')).toHaveTextContent('the first prompt')
    expect(screen.getByRole('tooltip')).toHaveTextContent('the first answer')

    fireEvent.click(markers()[0] ?? document.body, { detail: 0 })
    expect(loadThrough).toHaveBeenCalledWith(RAIL_SESSION_ID, 'old-1')
  })

  it('previews a prompt the Host still holds, sent as a file alone, by the file’s name (issue 590)', async () => {
    const path: PathNode[] = [
      ['old-1', 'user_message', fileOnlyTreePreview('old-1', 'notes.txt')],
      ['old-a1', 'assistant_message', 'read it'],
      ...turns(5).map(pathNode),
    ]
    const remoteHistory = remoteTranscriptHistory({
      workspace: windowedWorkspace(path, 2),
      sessionId: RAIL_SESSION_ID,
      loadEarlier: () => Promise.resolve(),
      loadThrough: () => Promise.resolve(),
    })
    await renderTranscript(section(turns(5), { remoteHistory }))

    fireEvent.focus(markers()[0] ?? document.body)

    expect(screen.getByRole('tooltip')).toHaveTextContent('notes.txt')
    expect(screen.getByRole('tooltip')).not.toHaveTextContent('(No content)')
  })

  /** Six 200px turns read from the live end of a 500px viewport: scrollTop 700. */
  describe('a press on a marker within one viewport', () => {
    beforeEach(() => stubMotionPreference(false))

    const press = (index: number) =>
      fireEvent.click(markers()[index] ?? document.body, { detail: 0 })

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

    it('leaves the view to a reader who presses a key that scrolls down during the glide', async () => {
      await renderTranscript(section(turns(6)))
      press(3)
      act(() => layout.glideBy(-60))

      fireEvent.keyDown(screen.getByRole('log'), { key: 'PageDown' })
      // The browser scrolls for the key, back to the live end, where the reader follows again.
      act(() => layout.glideBy(60))

      expect(layout.distanceToBottom()).toBe(0)
      expect(layout.mode()).toBe('following')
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
})
