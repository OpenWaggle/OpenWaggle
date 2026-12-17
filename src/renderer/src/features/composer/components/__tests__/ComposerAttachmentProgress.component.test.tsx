import { act, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendContextAttachmentToComposer } from '../../lib/context-attachment'
import { useComposerStore } from '../../state/composer-store'
import {
  attachedNames,
  deferred,
  installClipboardEvent,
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

/** Over the 12,000 characters at which a paste becomes an attachment. */
const LONG_PASTE_CHARACTERS = 12_001

beforeAll(installClipboardEvent)

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  vi.clearAllMocks()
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

  it('holds the slot of a long paste being prepared against picked files', async () => {
    const paste = deferred<unknown>()
    apiMock.prepareAttachmentFromText.mockReturnValueOnce(paste.promise)
    apiMock.prepareAttachments.mockResolvedValue([])
    await renderComposer()
    pasteIntoComposer('x'.repeat(LONG_PASTE_CHARACTERS))
    await waitFor(() => expect(apiMock.prepareAttachmentFromText).toHaveBeenCalledOnce())

    pickFiles(['a', 'b', 'c', 'd', 'e'].map((name) => new File([name], `${name}.txt`)))

    await waitFor(() => expect(apiMock.prepareAttachments).toHaveBeenCalledOnce())
    const [, picked] = apiMock.prepareAttachments.mock.calls[0] ?? []
    expect(picked).toHaveLength(4)
    await act(async () => {
      paste.resolve(prepared('Pasted Text 1.md', 'text'))
      await paste.promise
    })
  })

  it('leaves a long paste as text while files being prepared fill the draft', async () => {
    const preparation = deferred<unknown>()
    apiMock.prepareAttachments.mockReturnValue(preparation.promise)
    await renderComposer()
    pickFiles(['a', 'b', 'c', 'd', 'e'].map((name) => new File([name], `${name}.txt`)))

    pasteIntoComposer('x'.repeat(LONG_PASTE_CHARACTERS))

    await waitFor(() =>
      expect(useComposerStore.getState().input).toHaveLength(LONG_PASTE_CHARACTERS),
    )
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
