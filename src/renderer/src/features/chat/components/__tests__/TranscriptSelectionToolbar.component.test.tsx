import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { useUIStore } from '@/shell/ui-store'
import type { MessageChatRow } from '../../lib/types-chat-row'
import type { ChatRowRenderContext } from '../ChatRowRenderContext'

const ipc = vi.hoisted(() => ({
  copyRichTextToClipboard: vi.fn(),
  prepareAttachmentFromText: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

import { ChatRowRenderer } from '../ChatRowRenderer'
import { TranscriptSelectionToolbar } from '../TranscriptSelectionToolbar'
import { TranscriptSelectionToolbarSlot } from '../TranscriptSelectionToolbarSlot'
import { TRANSCRIPT_SELECTION_HOST } from '../../lib/transcript-selection-host'
import { renderInMemoryRouter } from '@/test-utils/memory-router'

const REPLY = [
  '**What I did**',
  '',
  '- Verified the label the way the gate itself does.',
  '- Re-ran the failed job on the existing run (attempt 2).',
].join('\n')

function context() {
  const extensions = { registry: null, projectPaths: [] }
  return {
    runtime: { sessionId: SessionId('session-1'), extensions },
    extensions,
    turnsByAnchorNodeId: new Map(),
    actions: { turnAnchorMessageIds: new Set<string>() },
    onDismissError: vi.fn(),
  } satisfies ChatRowRenderContext
}

function row(message: UIMessage) {
  return {
    type: 'message',
    message,
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
  } satisfies MessageChatRow
}

const ANSWER: UIMessage = {
  id: 'assistant-1',
  role: 'assistant',
  parts: [
    { type: 'thinking', content: 'The gate reads labels.' },
    { type: 'text', content: REPLY },
  ],
  createdAt: new Date('2026-12-07T08:41:12.000Z'),
}

const QUESTION: UIMessage = {
  id: 'user-1',
  role: 'user',
  parts: [{ type: 'text', content: 'Did the gate pass?' }],
  createdAt: new Date('2026-12-07T08:40:00.000Z'),
}

async function renderTranscript() {
  return renderInMemoryRouter(
    <>
      <ChatRowRenderer row={row(QUESTION)} context={context()} />
      <ChatRowRenderer row={row(ANSWER)} context={context()} />
      <TranscriptSelectionToolbar host={TRANSCRIPT_SELECTION_HOST} />
    </>,
  )
}

function textNodeWith(text: string) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent?.includes(text)) return node
  }
  throw new Error(`No text node holds ${text}`)
}

/** Selects from `from` to `to` and returns the node the selection ends in. */
function selectRange(from: string, to: string = from) {
  const start = textNodeWith(from)
  const end = textNodeWith(to)
  const range = document.createRange()
  range.setStart(start, start.textContent?.indexOf(from) ?? 0)
  range.setEnd(end, (end.textContent?.indexOf(to) ?? 0) + to.length)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  return end.parentElement ?? document.body
}

/** Selects from `from` to `to` and releases the mouse, as a drag in the transcript would. */
function select(from: string, to: string = from) {
  fireEvent.mouseUp(selectRange(from, to), { button: 0 })
}

describe('TranscriptSelectionToolbar', () => {
  afterEach(() => vi.restoreAllMocks())

  beforeEach(() => {
    vi.clearAllMocks()
    window.getSelection()?.removeAllRanges()
    useComposerStore.setState({
      input: '',
      attachments: [],
      activeDraftContextKey: 'session:session-1',
      lexicalEditor: null,
      cursorIndex: 0,
    })
    ipc.prepareAttachmentFromText.mockImplementation(
      async (text: string, _operationId: string, name: string) => ({
        id: 'attachment-1',
        kind: 'text',
        origin: 'auto-paste-text',
        name,
        path: `/tmp/${name}`,
        mimeType: 'text/markdown',
        sizeBytes: text.length,
        extractedText: text,
      }),
    )
  })

  it('adds the highlighted part of a reply to the message box as a quote', async () => {
    await renderTranscript()
    select('failed job')

    fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }))

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    const [xml, , name] = ipc.prepareAttachmentFromText.mock.calls[0] ?? []
    expect(name).toBe('Quote · failed job.md')
    expect(xml).toContain(
      '<excerpt author="assistant" kind="reply" sent_at="2026-12-07T08:41:12.000Z">',
    )
    expect(xml).toContain('>- Re-ran the failed job on the existing run (attempt 2).</source>')
    expect(useUIStore.getState().toastMessage).toBe('Added the quote to chat.')
    expect(window.getSelection()?.isCollapsed ?? true).toBe(true)
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()
  })

  it('adds a quote once when Add to chat is clicked again before it is ready', async () => {
    await renderTranscript()
    select('failed job')
    const button = await screen.findByRole('button', { name: 'Add to chat' })

    fireEvent.click(button)
    fireEvent.click(button)

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    expect(ipc.prepareAttachmentFromText).toHaveBeenCalledOnce()
  })

  it('offers nothing for a selection outside the agent replies', async () => {
    await renderTranscript()
    select('Did the gate')

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()
  })

  it('copies the highlighted reply as formatted text with its plain text', async () => {
    await renderTranscript()
    select('What I did', 'Verified the label')

    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }))

    expect(ipc.copyRichTextToClipboard).toHaveBeenCalledWith(
      'What I did\n\n• Verified the label',
      '<p><strong>What I did</strong></p><ul><li>Verified the label</li></ul>',
    )
    expect(useUIStore.getState().toastMessage).toBe('Copied the selection.')
  })

  it('stays beside the selection, still able to quote, while the transcript scrolls', async () => {
    await renderTranscript()
    select('failed job')
    await screen.findByRole('toolbar', { name: 'Transcript selection actions' })

    fireEvent.scroll(document)
    await new Promise((resolve) => requestAnimationFrame(resolve))

    expect(screen.getByRole('button', { name: 'Add to chat' })).toBeEnabled()
  })

  it('stops listening to the page once it unmounts', () => {
    const spies = [document, window].map((target) => ({
      target,
      add: vi.spyOn(target, 'addEventListener'),
      remove: vi.spyOn(target, 'removeEventListener'),
    }))
    const { unmount } = render(<TranscriptSelectionToolbar host={TRANSCRIPT_SELECTION_HOST} />)
    const added = spies.flatMap(({ target, add }) =>
      add.mock.calls.map(([type, listener]) => ({ target, type, listener })),
    )

    unmount()

    expect(added.length).toBeGreaterThan(0)
    for (const { target, type, listener } of added) {
      const spy = spies.find((candidate) => candidate.target === target)
      expect(spy?.remove.mock.calls.some(([t, l]) => t === type && l === listener)).toBe(true)
    }
  })

  it('closes on Escape and keeps the selection', async () => {
    await renderTranscript()
    select('failed job')
    await screen.findByRole('toolbar', { name: 'Transcript selection actions' })

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() =>
      expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull(),
    )
    expect(window.getSelection()?.toString()).toBe('failed job')
  })
})

describe('TranscriptSelectionToolbarSlot', () => {
  beforeEach(() => window.getSelection()?.removeAllRanges())

  async function renderWithSlot() {
    await renderInMemoryRouter(
      <>
        <ChatRowRenderer row={row(ANSWER)} context={context()} />
        <TranscriptSelectionToolbarSlot />
      </>,
    )
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()
  }

  // The toolbar is a lazy chunk the slot mounts when a selection first ends (see the host).
  it.each([
    ['a mouse', () => select('failed job')],
    [
      'the keyboard',
      () => {
        selectRange('failed job')
        fireEvent.keyUp(document, { key: 'ArrowRight', shiftKey: true })
      },
    ],
  ])('shows the toolbar for the first selection made with %s', async (_case, makeSelection) => {
    await renderWithSlot()

    makeSelection()

    await screen.findByRole('toolbar', { name: 'Transcript selection actions' })
    expect(screen.getByRole('button', { name: 'Add to chat' })).toBeEnabled()
  })

  it('shows nothing for a right click that selects a word, as the toolbar does later', async () => {
    await renderWithSlot()
    const end = selectRange('failed job')

    fireEvent.mouseUp(end, { button: 2 })
    fireEvent.keyUp(document, { key: 'c', metaKey: true })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()

    fireEvent.mouseUp(end, { button: 0 })
    await screen.findByRole('toolbar', { name: 'Transcript selection actions' })
  })
})
