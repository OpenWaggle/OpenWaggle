import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

/**
 * Every way of attaching says why the Session Host refused it (ADR 0079): a paste, a long paste,
 * the picker and a drop, for each kind of refusal. Before, a refusal could leave no chip and no
 * message.
 */

const openProject = vi.hoisted(() => {
  const project: { projectPath: string | null } = { projectPath: '/repo' }
  return project
})
const apiMock = vi.hoisted(() => ({
  prepareAttachments: vi.fn(),
  prepareChatAttachments: vi.fn(),
  prepareAttachmentFromText: vi.fn(),
  prepareImageAttachment: vi.fn(),
  readClipboardImage: vi.fn(),
  discardPreparedAttachment: vi.fn(),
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
    prepareChatAttachments: (...args: unknown[]) => apiMock.prepareChatAttachments(...args),
    prepareAttachmentFromText: (...args: unknown[]) => apiMock.prepareAttachmentFromText(...args),
    prepareImageAttachment: (...args: unknown[]) => apiMock.prepareImageAttachment(...args),
    readClipboardImage: (...args: unknown[]) => apiMock.readClipboardImage(...args),
    discardPreparedAttachment: (...args: unknown[]) => apiMock.discardPreparedAttachment(...args),
    onPrepareAttachmentFromTextProgress: () => () => undefined,
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => openProject }))

/** The reasons a Host refusal carries, as Electron hands them to the window. */
const REFUSALS = [
  {
    kind: 'the attachment quota',
    reason:
      'Your unsent attachments have used up their space. Remove some from your drafts, or send them, to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.',
  },
  { kind: 'the size', reason: 'Attachment exceeds 100 MB: big.png' },
  { kind: 'the type', reason: 'Unsupported Session image type: text/plain' },
  {
    kind: 'a draining Host',
    reason: 'The Session Host is stopping; try again once it has stopped.',
  },
  {
    kind: 'an unreachable Host',
    reason:
      '"attachments:prepare-image-from-bytes" needs the Session Host, and this window is not attached to it.',
  },
] as const

function electronRejection(channel: string, reason: string) {
  return new Error(`Error invoking remote method '${channel}': Error: ${reason}`)
}

function prepared(name: string, id = `attachment-${name}`) {
  return {
    id,
    kind: 'image' as const,
    origin: 'user-file' as const,
    name,
    path: `/tmp/prepared/${name}`,
    mimeType: 'image/png',
    sizeBytes: 4,
    extractedText: '',
  }
}

function imageFile(name = 'big.png') {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: 'image/png' })
}

/** jsdom has no ClipboardEvent, so the test gives one the shape Chromium uses. */
function paste(payload: { readonly files?: readonly File[]; readonly text?: string }) {
  const files = payload.files ?? []
  const text = payload.text ?? ''
  const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files,
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      items: files.map((file) => ({ getAsFile: () => file, kind: 'file', type: file.type })),
      types: text ? ['text/plain'] : ['Files'],
    },
  })
  fireEvent(screen.getByRole('textbox', { name: 'Message input' }), event)
}

function drop(files: readonly File[]) {
  fireEvent.drop(screen.getByRole('region', { name: 'Composer file drop zone' }), {
    dataTransfer: { files, types: ['Files'] },
  })
}

function pick(files: readonly File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')
  if (!input) throw new Error('Expected the composer file input.')
  fireEvent.change(input, { target: { files } })
}

const onToast = vi.fn()

function renderComposer() {
  renderWithQueryClient(
    <Composer
      onSend={vi.fn()}
      onEnqueue={vi.fn()}
      onCancel={vi.fn()}
      isLoading={false}
      onToast={onToast}
    />,
  )
}

/** The reason is in the composer, without Electron's transport prefix, and in a toast. */
async function expectToldWhy(reason: string) {
  await waitFor(() => expect(screen.getByText(reason)).toBeTruthy())
  expect(onToast).toHaveBeenCalledWith(reason)
  expect(screen.queryByText(/Error invoking remote method/u)).toBeNull()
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
  openProject.projectPath = '/repo'
  apiMock.readClipboardImage.mockResolvedValue({
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    mimeType: 'image/png',
  })
  apiMock.discardPreparedAttachment.mockResolvedValue(undefined)
})

afterEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
})

describe('a refused attachment says why', () => {
  describe.each(REFUSALS)('refused for $kind', ({ reason }) => {
    it('when a clipboard image is pasted', async () => {
      apiMock.prepareImageAttachment.mockRejectedValue(
        electronRejection('attachments:prepare-image-from-bytes', reason),
      )
      renderComposer()

      paste({})

      await expectToldWhy(reason)
      expect(useComposerStore.getState().attachments).toEqual([])
    })

    it('when a file is pasted in a project Session', async () => {
      apiMock.prepareAttachments.mockRejectedValue(
        electronRejection('attachments:prepare-image-from-bytes', reason),
      )
      renderComposer()

      paste({ files: [imageFile()] })

      await expectToldWhy(reason)
    })

    it('when a file is pasted in a Chat', async () => {
      openProject.projectPath = null
      apiMock.prepareChatAttachments.mockRejectedValue(
        electronRejection('attachments:prepare-for-chat', reason),
      )
      renderComposer()

      paste({ files: [imageFile()] })

      await expectToldWhy(reason)
    })

    it('when a file is picked', async () => {
      apiMock.prepareAttachments.mockRejectedValue(electronRejection('attachments:prepare', reason))
      renderComposer()

      pick([imageFile('notes.txt')])

      await expectToldWhy(reason)
    })

    it('when a file is dropped', async () => {
      apiMock.prepareAttachments.mockRejectedValue(electronRejection('attachments:prepare', reason))
      renderComposer()

      drop([imageFile()])

      await expectToldWhy(reason)
    })

    it('when a long paste is turned into an attachment', async () => {
      apiMock.prepareAttachmentFromText.mockRejectedValue(
        electronRejection('attachments:prepare-from-text', reason),
      )
      renderComposer()

      paste({ text: 'x'.repeat(13_000) })

      const message = `Could not turn the long paste into an attachment: ${reason.replace(/\.$/u, '')}. Paste it again, or attach it as a file.`
      await expectToldWhy(message)
    })
  })

  // The draft that took the paste may no longer be the one shown when the Host answers.
  it('still says why after the person moved to another draft', async () => {
    const reason =
      'Your unsent attachments have used up their space. Remove some from your drafts, or send them, to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'
    let reject: (error: Error) => void = () => undefined
    apiMock.prepareImageAttachment.mockReturnValue(
      new Promise((_resolve, rejectPrepare) => {
        reject = rejectPrepare
      }),
    )
    useComposerStore.getState().setActiveDraftContextKey('session:first')
    renderComposer()

    paste({})
    await waitFor(() => expect(apiMock.prepareImageAttachment).toHaveBeenCalled())
    useComposerStore.getState().switchScopedDraftContext('session:second')
    reject(electronRejection('attachments:prepare-image-from-bytes', reason))

    await waitFor(() => expect(onToast).toHaveBeenCalledWith(reason))
  })

  it('releases what the Host prepared for a draft the person already left, and says so', async () => {
    let resolve: (attachment: ReturnType<typeof prepared>) => void = () => undefined
    apiMock.prepareImageAttachment.mockReturnValue(
      new Promise((resolvePrepare) => {
        resolve = resolvePrepare
      }),
    )
    useComposerStore.getState().setActiveDraftContextKey('session:first')
    renderComposer()

    paste({})
    await waitFor(() => expect(apiMock.prepareImageAttachment).toHaveBeenCalled())
    useComposerStore.getState().switchScopedDraftContext('session:second')
    resolve(prepared('pasted-image.png'))

    await waitFor(() =>
      expect(apiMock.discardPreparedAttachment).toHaveBeenCalledWith(prepared('pasted-image.png')),
    )
    expect(onToast).toHaveBeenCalledWith(
      'The draft changed before the attachment was added. Attach it again.',
    )
  })

  it('says a paste was refused because the message is full', async () => {
    useComposerStore
      .getState()
      .addAttachments(['a', 'b', 'c', 'd', 'e'].map((name) => prepared(`${name}.png`)))
    renderComposer()

    paste({})

    await expectToldWhy('A message can include up to 5 attachments.')
    expect(apiMock.prepareImageAttachment).not.toHaveBeenCalled()
  })

  it('says which dropped files were past the attachment limit', async () => {
    useComposerStore
      .getState()
      .addAttachments(['a', 'b', 'c', 'd'].map((name) => prepared(`${name}.png`)))
    apiMock.prepareAttachments.mockResolvedValue([
      { attachment: prepared('one.png'), fileIndex: 0 },
    ])
    renderComposer()

    drop([imageFile('one.png'), imageFile('two.png')])

    await waitFor(() =>
      expect(onToast).toHaveBeenCalledWith(
        'Attached 1 file. A message can include up to 5 attachments.',
      ),
    )
  })

  it('says nothing in a paste could be attached', async () => {
    apiMock.prepareAttachments.mockResolvedValue([])
    renderComposer()

    paste({ files: [new File(['notes'], 'notes.bin')] })

    await expectToldWhy('Nothing here could be attached: only files on disk and images can be.')
  })
})
