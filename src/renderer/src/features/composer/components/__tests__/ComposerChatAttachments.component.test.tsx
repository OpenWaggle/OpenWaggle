import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

/** The saved open project, which the chat route clears for a Chat in the background. */
const openProject = vi.hoisted(() => {
  const project: { projectPath: string | null } = { projectPath: null }
  return project
})
const apiMock = vi.hoisted(() => ({
  prepareAttachments: vi.fn(),
  prepareChatAttachments: vi.fn(),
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
    prepareChatAttachments: (...args: unknown[]) => apiMock.prepareChatAttachments(...args),
    prepareImageAttachment: (...args: unknown[]) => apiMock.prepareImageAttachment(...args),
    readClipboardImage: (...args: unknown[]) => apiMock.readClipboardImage(...args),
  }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
// A Chat, or a new one, leaves the open project: the composer has none (ADR 0075).
vi.mock('@/features/sessions/hooks', () => ({ useProject: () => openProject }))

function prepared(name: string, kind: 'file' | 'image') {
  return {
    id: `attachment-${name}`,
    kind,
    origin: 'user-file' as const,
    name,
    path: `/Users/me/${name}`,
    mimeType: kind === 'file' ? 'application/octet-stream' : 'image/png',
    sizeBytes: 4,
    extractedText: '',
  }
}

/** jsdom has no ClipboardEvent, so the test gives one the shape Chromium uses. */
function pasteIntoComposer(files: readonly File[]) {
  const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files,
      getData: () => '',
      items: files.map((file) => ({ getAsFile: () => file, kind: 'file', type: file.type })),
      types: ['Files'],
    },
  })
  fireEvent(screen.getByRole('textbox', { name: 'Message input' }), event)
}

function attachedNames() {
  return useComposerStore.getState().attachments.map(({ name }) => name)
}

function renderComposer() {
  renderWithQueryClient(
    <Composer onSend={vi.fn()} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />,
  )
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

describe('attaching files in a Chat', () => {
  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    vi.clearAllMocks()
  })

  it('attaches a pasted file of any type for the Chat', async () => {
    apiMock.prepareChatAttachments.mockResolvedValue([
      { attachment: prepared('budget.xlsx', 'file'), fileIndex: 0 },
    ])
    renderComposer()
    const workbook = new File(['cells'], 'budget.xlsx')

    pasteIntoComposer([workbook])

    await waitFor(() => expect(attachedNames()).toEqual(['budget.xlsx']))
    expect(apiMock.prepareChatAttachments).toHaveBeenCalledWith([workbook])
    expect(apiMock.prepareAttachments).not.toHaveBeenCalled()
  })

  it('attaches a screenshot pasted from the clipboard', async () => {
    apiMock.readClipboardImage.mockResolvedValue({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      mimeType: 'image/png',
    })
    apiMock.prepareImageAttachment.mockResolvedValue(prepared('pasted-image.png', 'image'))
    renderComposer()

    pasteIntoComposer([])

    await waitFor(() => expect(attachedNames()).toEqual(['pasted-image.png']))
  })

  it('attaches a file dropped on the composer', async () => {
    apiMock.prepareChatAttachments.mockResolvedValue([
      { attachment: prepared('lease.pdf', 'file'), fileIndex: 0 },
    ])
    renderComposer()
    const lease = new File(['%PDF'], 'lease.pdf')

    fireEvent.drop(screen.getByRole('region', { name: 'Composer file drop zone' }), {
      dataTransfer: { files: [lease], types: ['Files'] },
    })

    await waitFor(() => expect(attachedNames()).toEqual(['lease.pdf']))
    expect(apiMock.prepareChatAttachments).toHaveBeenCalledWith([lease])
  })

  it('offers Attach files in the add menu, without the entries a project needs', () => {
    renderComposer()

    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }))

    expect(screen.getByRole('menuitem', { name: /Attach files/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /Reference project file/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Start Waggle/ })).toBeNull()
    // A Chat has no project, so its skills are the user's own.
    expect(screen.getByRole('menuitem', { name: /Use a skill/ })).toHaveTextContent(
      'Apply an enabled skill',
    )
    expect(screen.getByRole('menu')).not.toHaveTextContent(/project/i)
  })
})

describe('attaching files in a Chat while the saved project still names the previous one', () => {
  const CHAT = {
    id: SessionId('chat-1'),
    title: 'Lisbon weekend',
    projectPath: null,
    chatFolderPath: '/Users/me/.openwaggle/chats/2026-12-04-lisbon-weekend-chat0001',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  } satisfies SessionDetail

  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    vi.clearAllMocks()
    openProject.projectPath = '/repo/previous'
    apiMock.prepareChatAttachments.mockResolvedValue([
      { attachment: prepared('lease.pdf', 'file'), fileIndex: 0 },
    ])
  })

  afterEach(() => {
    openProject.projectPath = null
    useChatStore.setState(useChatStore.getInitialState(), true)
  })

  it('attaches into a New chat draft, with the add menu of a Chat', async () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    renderComposer()
    const lease = new File(['%PDF'], 'lease.pdf')

    pasteIntoComposer([lease])

    await waitFor(() => expect(attachedNames()).toEqual(['lease.pdf']))
    expect(apiMock.prepareChatAttachments).toHaveBeenCalledWith([lease])
    expect(apiMock.prepareAttachments).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }))
    expect(screen.queryByRole('menuitem', { name: /Reference project file/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Start Waggle/ })).toBeNull()
  })

  it('attaches into an open Chat', async () => {
    useChatStore.setState({ activeSessionId: CHAT.id, activeSession: CHAT })
    renderComposer()
    const lease = new File(['%PDF'], 'lease.pdf')

    pasteIntoComposer([lease])

    await waitFor(() => expect(attachedNames()).toEqual(['lease.pdf']))
    expect(apiMock.prepareChatAttachments).toHaveBeenCalledWith([lease])
    expect(apiMock.prepareAttachments).not.toHaveBeenCalled()
  })
})
