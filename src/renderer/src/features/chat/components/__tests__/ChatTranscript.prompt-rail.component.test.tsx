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
import { readingPositionKey, storeReadingPosition } from '../../lib/transcript-reading-positions'
import { remoteTranscriptHistory } from '../../lib/transcript-remote-history'
import type { ChatTranscriptSectionState } from '../../model'
import { ChatTranscript } from '../ChatTranscript'
import {
  assistantMessage,
  installLayout,
  ownSessionSection as section,
  turns,
} from './transcript-layout.test-harness'

/** Where the conversation frame must start for the rail to fit beside it. */
const GUTTER = 48
const RAIL = { name: 'User messages' }

function pathNode(message: UIMessage) {
  const node: PathNode = [
    message.id,
    message.role === 'user' ? 'user_message' : 'assistant_message',
  ]
  return node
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

  it('lands on an earlier prompt whose loaded row carries a reconciled optimistic id', async () => {
    // Regression: a Session visited earlier in the window keeps optimistic user ids in
    // useAgentChat; loading an earlier prompt by persisted node id left pendingRestoreKey
    // unmatched and never scrolled.
    const recent = turns(25)
    const path: PathNode[] = [
      ['old-0', 'user_message', 'first prompt'],
      ['old-a0', 'assistant_message', 'first answer'],
      ['old-1', 'user_message', 'earlier prompt'],
      ['old-a1', 'assistant_message', 'earlier answer'],
      ...recent.map(pathNode),
    ]
    const loadThrough = vi.fn(() => Promise.resolve())
    const remoteHistory = remoteTranscriptHistory({
      workspace: windowedWorkspace(path, 4),
      sessionId: RAIL_SESSION_ID,
      loadEarlier: () => Promise.resolve(),
      loadThrough,
    })
    const initial = section(recent, { remoteHistory })
    const view = await renderTranscript(initial)

    fireEvent.click(markers()[1] ?? document.body, { detail: 0 })
    expect(loadThrough).toHaveBeenCalledWith(RAIL_SESSION_ID, 'old-1')

    const reconciledEarlier: UIMessage = {
      id: 'optimistic-user-1',
      role: 'user',
      parts: [{ type: 'text', content: 'earlier prompt' }],
      metadata: { sessionNodeId: 'old-1' },
    }
    const loadedMessages = [
      {
        id: 'old-0',
        role: 'user' as const,
        parts: [{ type: 'text' as const, content: 'first prompt' }],
      },
      assistantMessage('old-a0', false),
      reconciledEarlier,
      assistantMessage('old-a1', false),
      ...recent,
    ]
    view.rerender(
      <ChatTranscript
        section={section(loadedMessages, {
          activeSessionId: initial.activeSessionId,
          remoteHistory: null,
        })}
      />,
    )
    act(() => layout.flushScroll())

    expect(layout.rowTop('message:optimistic-user-1')).toBe(24)
    expect(layout.mode()).toBe('anchored:message:optimistic-user-1')
  })

  it('retries loading an earlier prompt when re-clicked on an idle Session or after interruption', async () => {
    // Regression: useRemoteAnchorLoad retained requested.current across a settled restore or a
    // repeated click on an idle Session, so clicking the same remote marker again never retried.
    const path: PathNode[] = [
      ['old-1', 'user_message', 'the first prompt'],
      ['old-a1', 'assistant_message', 'the first answer'],
      ...turns(5).map(pathNode),
    ]
    const loadThrough = vi.fn(() => Promise.resolve())
    const remoteHistory = remoteTranscriptHistory({
      workspace: windowedWorkspace(path, 2),
      sessionId: RAIL_SESSION_ID,
      loadEarlier: () => Promise.resolve(),
      loadThrough,
    })
    await renderTranscript(section(turns(5), { remoteHistory }))

    fireEvent.click(markers()[0] ?? document.body, { detail: 0 })
    expect(loadThrough).toHaveBeenCalledTimes(1)

    // Re-clicking the same marker on an idle Session without scrolling away retries loadThrough.
    fireEvent.click(markers()[0] ?? document.body, { detail: 0 })
    expect(loadThrough).toHaveBeenCalledTimes(2)

    // Reader scrolls away before the load lands, cancelling the pending restore, then clicks again.
    act(() => layout.wheelScroll(-40))
    fireEvent.click(markers()[0] ?? document.body, { detail: 0 })

    expect(loadThrough).toHaveBeenCalledTimes(3)
    expect(loadThrough).toHaveBeenLastCalledWith(RAIL_SESSION_ID, 'old-1')
  })

  it('restores a saved reading position onto a reconciled optimistic user row', async () => {
    const messages = turns(12).map((message) =>
      message.id === 'u3'
        ? { ...message, id: 'optimistic-user-3', metadata: { sessionNodeId: 'u3' } }
        : message,
    )
    const initial = section(messages)
    if (initial.activeSessionId === null) throw new Error('expected activeSessionId')
    storeReadingPosition(
      readingPositionKey(initial.activeSessionId, initial.activeBranchId ?? null),
      { key: 'message:u3', top: 40 },
    )

    await renderTranscript(initial)
    act(() => layout.flushScroll())

    expect(layout.rowTop('message:optimistic-user-3')).toBe(40)
    expect(layout.mode()).toBe('anchored:message:optimistic-user-3')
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
})
