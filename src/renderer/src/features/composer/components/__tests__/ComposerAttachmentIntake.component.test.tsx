import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { $getRoot } from 'lexical'
import { appendContextAttachmentToComposer } from '../../lib/context-attachment'
import { setEditorDraft } from '../../lib/lexical-utils'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

const apiMock = vi.hoisted(() => ({
  prepareAttachments: vi.fn(),
  prepareAttachmentFromText: vi.fn(),
  prepareImageAttachment: vi.fn(),
  readClipboardImage: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    listWagglePresets: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    prepareAttachments: (...args: unknown[]) => apiMock.prepareAttachments(...args),
    prepareAttachmentFromText: (...args: unknown[]) => apiMock.prepareAttachmentFromText(...args),
    prepareImageAttachment: (...args: unknown[]) => apiMock.prepareImageAttachment(...args),
    readClipboardImage: (...args: unknown[]) => apiMock.readClipboardImage(...args),
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => ({ projectPath: '/repo' }) }))

function prepared(name: string, kind: 'file' | 'image' | 'text') {
  return {
    id: `attachment-${name}`,
    kind,
    origin: 'user-file' as const,
    name,
    path: `/repo/${name}`,
    mimeType: kind === 'image' ? 'image/png' : 'text/plain',
    sizeBytes: 4,
    extractedText: '',
  }
}

function deferred<Value>() {
  let resolve: (value: Value) => void = () => undefined
  let reject: (cause: Error) => void = () => undefined
  const promise = new Promise<Value>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

/** jsdom has no ClipboardEvent, so the test gives one the shape Chromium uses. */
function pasteIntoComposer() {
  const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], getData: () => '', items: [], types: ['Files'] },
  })
  fireEvent(messageInput(), event)
}

function messageInput() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

function pickFiles(files: readonly File[]) {
  fireEvent.change(screen.getByLabelText('Attach files'), { target: { files } })
}

function dropOnComposer(files: readonly File[]) {
  const zone = screen.getByRole('region', { name: 'Composer file drop zone' })
  fireEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } })
}

function attachedNames() {
  return useComposerStore.getState().attachments.map(({ name }) => name)
}

const MOUNT_TIMEOUT_MS = 5_000

/** Renders the composer and waits for its own focus on mount, so a test's focus is not taken. */
async function renderComposer() {
  renderWithQueryClient(
    <>
      <Button type="button">Elsewhere</Button>
      <Composer onSend={vi.fn()} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />
    </>,
  )
  // A first composer mount is slow under a busy full run.
  await waitFor(() => expect(messageInput()).toHaveFocus(), { timeout: MOUNT_TIMEOUT_MS })
}

function focusOutsideComposer() {
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
  act(() => elsewhere.focus())
  return elsewhere
}

beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  if (typeof globalThis.ClipboardEvent === 'undefined') {
    Object.defineProperty(globalThis, 'ClipboardEvent', {
      configurable: true,
      value: class extends Event {},
    })
  }
})

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  vi.clearAllMocks()
})

describe('returning the caret to the composer after an attachment lands', () => {
  it('focuses the composer once picked files attach', async () => {
    apiMock.prepareAttachments.mockResolvedValue([
      { attachment: prepared('notes.txt', 'text'), fileIndex: 0 },
    ])
    await renderComposer()
    focusOutsideComposer()

    pickFiles([new File(['notes'], 'notes.txt')])

    await waitFor(() => expect(attachedNames()).toEqual(['notes.txt']))
    await waitFor(() => expect(messageInput()).toHaveFocus())
  })

  it('focuses the composer once a quote or terminal selection attaches', async () => {
    apiMock.prepareAttachmentFromText.mockResolvedValue(prepared('Quote.md', 'text'))
    await renderComposer()
    focusOutsideComposer()

    await act(() =>
      appendContextAttachmentToComposer({ text: 'quoted', name: 'Quote.md', subject: 'the quote' }),
    )

    expect(attachedNames()).toEqual(['Quote.md'])
    expect(messageInput()).toHaveFocus()
  })

  it('focuses the composer once a dropped file attaches', async () => {
    apiMock.prepareAttachments.mockResolvedValue([
      { attachment: prepared('shot.png', 'image'), fileIndex: 0 },
    ])
    await renderComposer()
    focusOutsideComposer()

    dropOnComposer([new File(['a'], 'shot.png', { type: 'image/png' })])

    await waitFor(() => expect(attachedNames()).toEqual(['shot.png']))
    await waitFor(() => expect(messageInput()).toHaveFocus())
  })

  it('keeps the caret where it was for a screenshot pasted into the composer', async () => {
    const preparation = deferred<unknown>()
    apiMock.readClipboardImage.mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mimeType: 'image/png',
    })
    apiMock.prepareImageAttachment.mockReturnValue(preparation.promise)
    await renderComposer()
    const editor = useComposerStore.getState().lexicalEditor
    if (editor === null) throw new Error('The composer registered no editor')
    act(() => {
      setEditorDraft(editor, 'hello world', null)
      editor.update(() => $getRoot().selectStart(), { discrete: true })
    })
    expect(window.getSelection()?.anchorOffset).toBe(0)

    pasteIntoComposer()
    await act(async () => {
      preparation.resolve(prepared('pasted-image.png', 'image'))
      await preparation.promise
    })

    await waitFor(() => expect(attachedNames()).toEqual(['pasted-image.png']))
    expect(messageInput()).toHaveFocus()
    expect(window.getSelection()?.anchorOffset).toBe(0)
  })

  it('leaves focus where the person moved it while the attachment was prepared', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValue(preparation.promise)
    await renderComposer()
    act(() => screen.getByRole('button', { name: 'Add to message' }).focus())

    pickFiles([new File(['notes'], 'notes.txt')])
    const elsewhere = focusOutsideComposer()
    await act(async () => {
      preparation.resolve([{ attachment: prepared('notes.txt', 'text'), fileIndex: 0 }])
      await preparation.promise
    })

    await waitFor(() => expect(attachedNames()).toEqual(['notes.txt']))
    expect(elsewhere).toHaveFocus()
  })

  it('does not take focus for an attachment that failed', async () => {
    apiMock.prepareAttachments.mockRejectedValue(new Error('The file is too large.'))
    await renderComposer()
    const elsewhere = focusOutsideComposer()

    pickFiles([new File(['notes'], 'notes.txt')])

    await waitFor(() =>
      expect(useComposerStore.getState().attachmentError).toBe('The file is too large.'),
    )
    expect(elsewhere).toHaveFocus()
  })
})

describe('showing progress while an attachment is prepared', () => {
  it('shows a progress bar for a pasted screenshot until it attaches', async () => {
    const preparation = deferred<unknown>()
    apiMock.readClipboardImage.mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mimeType: 'image/png',
    })
    apiMock.prepareImageAttachment.mockReturnValue(preparation.promise)
    await renderComposer()

    pasteIntoComposer()

    expect(
      await screen.findByRole('progressbar', { name: 'Attaching pasted-image.png' }),
    ).toBeInTheDocument()
    await act(async () => {
      preparation.resolve(prepared('pasted-image.png', 'image'))
      await preparation.promise
    })
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Remove pasted-image.png' })).toBeInTheDocument()
  })

  it('shows a progress bar for each picked file until they attach', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValue(preparation.promise)
    await renderComposer()

    pickFiles([new File(['a'], 'shot.png', { type: 'image/png' }), new File(['b'], 'notes.txt')])

    expect(
      await screen.findByRole('progressbar', { name: 'Attaching shot.png' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Attaching notes.txt' })).toBeInTheDocument()
    await act(async () => {
      preparation.resolve([
        { attachment: prepared('shot.png', 'image'), fileIndex: 0 },
        { attachment: prepared('notes.txt', 'text'), fileIndex: 1 },
      ])
      await preparation.promise
    })
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  })

  it('shows a progress bar for a quote until it attaches, and clears it when it fails', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachmentFromText.mockReturnValue(preparation.promise)
    await renderComposer()

    const attaching = appendContextAttachmentToComposer({
      text: 'quoted',
      name: 'Quote.md',
      subject: 'the quote',
    })

    expect(
      await screen.findByRole('progressbar', { name: 'Attaching Quote.md' }),
    ).toBeInTheDocument()
    await act(async () => {
      preparation.reject(new Error('Host unavailable'))
      await expect(attaching).rejects.toThrow('Host unavailable')
    })
    await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  })

  it('counts files still being prepared against the attachment limit', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValueOnce(preparation.promise)
    apiMock.prepareAttachments.mockResolvedValueOnce([])
    await renderComposer()
    pickFiles([new File(['a'], 'a.txt'), new File(['b'], 'b.txt'), new File(['c'], 'c.txt')])
    await screen.findByRole('progressbar', { name: 'Attaching c.txt' })

    pickFiles([new File(['d'], 'd.txt'), new File(['e'], 'e.txt'), new File(['f'], 'f.txt')])

    await waitFor(() => expect(apiMock.prepareAttachments).toHaveBeenCalledTimes(2))
    const [, secondPick] = apiMock.prepareAttachments.mock.calls[1] ?? []
    expect(secondPick).toHaveLength(2)
    await act(async () => {
      preparation.resolve([])
      await preparation.promise
    })
  })

  it('holds the slots of files picked a moment ago, before their chips show', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValueOnce(preparation.promise)
    apiMock.prepareAttachments.mockResolvedValueOnce([])
    await renderComposer()

    pickFiles([new File(['a'], 'a.txt'), new File(['b'], 'b.txt'), new File(['c'], 'c.txt')])
    pickFiles([new File(['d'], 'd.txt'), new File(['e'], 'e.txt'), new File(['f'], 'f.txt')])

    await waitFor(() => expect(apiMock.prepareAttachments).toHaveBeenCalledTimes(2))
    const [, secondPick] = apiMock.prepareAttachments.mock.calls[1] ?? []
    expect(secondPick).toHaveLength(2)
    await act(async () => {
      preparation.resolve([])
      await preparation.promise
    })
  })

  it('refuses a quote while files being prepared fill the draft', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValue(preparation.promise)
    await renderComposer()
    pickFiles(['a', 'b', 'c', 'd', 'e'].map((name) => new File([name], `${name}.txt`)))

    await expect(
      appendContextAttachmentToComposer({ text: 'quoted', name: 'Quote.md', subject: 'the quote' }),
    ).rejects.toThrow('Remove an attachment before adding the quote')
    expect(apiMock.prepareAttachmentFromText).not.toHaveBeenCalled()
    await act(async () => {
      preparation.resolve([])
      await preparation.promise
    })
  })

  it('shows nothing for an attachment that is ready at once', async () => {
    apiMock.prepareAttachments.mockResolvedValue([
      { attachment: prepared('notes.txt', 'text'), fileIndex: 0 },
    ])
    await renderComposer()

    pickFiles([new File(['notes'], 'notes.txt')])

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    await waitFor(() => expect(attachedNames()).toEqual(['notes.txt']))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })
})
