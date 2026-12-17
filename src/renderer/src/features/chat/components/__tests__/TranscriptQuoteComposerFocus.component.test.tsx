import { QueryClientProvider } from '@tanstack/react-query'
import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Composer } from '@/features/composer/components'
import { useComposerStore } from '@/features/composer/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { Button } from '@/shared/ui/Button'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import type { MessageChatRow } from '../../lib/types-chat-row'
import { TRANSCRIPT_SELECTION_HOST } from '../../lib/transcript-selection-host'
import type { ChatRowRenderContext } from '../ChatRowRenderContext'
import { ChatRowRenderer } from '../ChatRowRenderer'
import { TranscriptSelectionToolbar } from '../TranscriptSelectionToolbar'

const ipc = vi.hoisted(() => ({ prepareAttachmentFromText: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    listWagglePresets: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    prepareAttachmentFromText: (...args: unknown[]) => ipc.prepareAttachmentFromText(...args),
  }),
}))
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => ({ projectPath: '/repo' }) }))

const ANSWER: UIMessage = {
  id: 'assistant-1',
  role: 'assistant',
  parts: [{ type: 'text', content: 'Re-ran the failed job on the existing run.' }],
  createdAt: new Date('2026-12-07T08:41:12.000Z'),
}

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

function answerRow() {
  return {
    type: 'message',
    message: ANSWER,
    isStreaming: false,
    isRunActive: false,
    showTurnDivider: false,
  } satisfies MessageChatRow
}

function messageInput() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

/** Selects `text` in the reply and returns the node it is in. */
function selectTextInReply(text: string) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node !== null && !(node.textContent ?? '').includes(text)) node = walker.nextNode()
  if (node === null) throw new Error(`No text node holds ${text}`)
  const start = node.textContent?.indexOf(text) ?? 0
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, start + text.length)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  return node
}

/** Selects `text` in the reply and releases the mouse, as a drag in the transcript would. */
function selectInReply(text: string) {
  const node = selectTextInReply(text)
  fireEvent.mouseUp(node.parentElement ?? document.body, { button: 0 })
}

const MOUNT_TIMEOUT_MS = 5_000

beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  vi.clearAllMocks()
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

async function renderTranscriptAndComposer() {
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChatRowRenderer row={answerRow()} context={context()} />
      <TranscriptSelectionToolbar host={TRANSCRIPT_SELECTION_HOST} />
      <Button type="button">Elsewhere</Button>
      <Composer onSend={vi.fn()} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />
    </QueryClientProvider>,
  )
  // A first composer mount is slow under a busy full run.
  await waitFor(() => expect(messageInput()).toHaveFocus(), { timeout: MOUNT_TIMEOUT_MS })
  act(() => messageInput().blur())
}

describe('quoting a reply', () => {
  it('puts the caret back in the composer with the quote attached', async () => {
    await renderTranscriptAndComposer()

    selectInReply('failed job')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }))

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    await waitFor(() => expect(messageInput()).toHaveFocus())
    // The caret is in the composer, not cleared with the transcript's selection.
    const selection = window.getSelection()
    expect(selection?.rangeCount).toBe(1)
    expect(messageInput().contains(selection?.anchorNode ?? null)).toBe(true)
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()
  })

  it('clears the reply selection when focus moved elsewhere while the quote was prepared', async () => {
    let finish: () => void = () => undefined
    ipc.prepareAttachmentFromText.mockImplementation(
      (text: string, _operationId: string, name: string) =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              id: 'attachment-1',
              kind: 'text',
              origin: 'auto-paste-text',
              name,
              path: `/tmp/${name}`,
              mimeType: 'text/markdown',
              sizeBytes: text.length,
              extractedText: text,
            })
        }),
    )
    await renderTranscriptAndComposer()

    selectInReply('failed job')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to chat' }))
    await waitFor(() => expect(ipc.prepareAttachmentFromText).toHaveBeenCalled())
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    act(() => elsewhere.focus())
    // jsdom moves the selection with focus; Chromium leaves it in the reply, as here.
    selectTextInReply('failed job')
    await act(async () => finish())

    await waitFor(() => expect(useComposerStore.getState().attachments).toHaveLength(1))
    expect(elsewhere).toHaveFocus()
    await waitFor(() => expect(window.getSelection()?.rangeCount ?? 0).toBe(0))
    expect(screen.queryByRole('toolbar', { name: 'Transcript selection actions' })).toBeNull()
  })
})
