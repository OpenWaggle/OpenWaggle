import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
      <TranscriptSelectionToolbar />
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

/** Selects from `from` to `to` and releases the mouse, as a drag in the transcript would. */
function select(from: string, to: string = from) {
  const start = textNodeWith(from)
  const end = textNodeWith(to)
  const range = document.createRange()
  range.setStart(start, start.textContent?.indexOf(from) ?? 0)
  range.setEnd(end, (end.textContent?.indexOf(to) ?? 0) + to.length)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  fireEvent.mouseUp(end.parentElement ?? document.body, { button: 0 })
}

describe('TranscriptSelectionToolbar', () => {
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
