import { act, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { $getRoot } from 'lexical'
import { captureComposerFocusReturn } from '../../lib/composer-focus-return'
import { appendContextAttachmentToComposer } from '../../lib/context-attachment'
import { setEditorDraft } from '../../lib/lexical-utils'
import { useComposerStore } from '../../state/composer-store'
import {
  attachedNames,
  deferred,
  dropOnComposer,
  focusOutsideComposer,
  installClipboardEvent,
  messageInput,
  pasteIntoComposer,
  pickFiles,
  prepared,
  renderComposer,
} from './composer-attachment-intake.test-support'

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

beforeAll(installClipboardEvent)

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

  it('does not take focus for an attachment that lands after a switch to another draft', async () => {
    await renderComposer()
    const elsewhere = focusOutsideComposer()
    const returnFocus = captureComposerFocusReturn()

    act(() => useComposerStore.setState({ activeDraftContextKey: 'session:another' }))
    act(() => returnFocus())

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
