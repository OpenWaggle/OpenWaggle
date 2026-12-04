import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import { act, fireEvent, screen } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  openWorkspaceFile: vi.fn(),
  searchWorkspaceFiles: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: { searchWorkspaceFiles: mocks.searchWorkspaceFiles },
}))

vi.mock('@/features/workspace-files/hooks', () => ({
  useOpenWorkspaceFile: () => mocks.openWorkspaceFile,
}))

import { ProjectFilePicker } from '../ProjectFilePicker'

describe('ProjectFilePicker keyboard behavior', () => {
  beforeAll(() => {
    installModalDialogStub()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({ activeSessionId: null, activeSession: null, draftSession: null })
    usePreferencesStore.setState((state) => ({
      ...state,
      settings: { ...DEFAULT_SETTINGS, projectPath: '/project' },
    }))
  })

  it("searches a Chat's own folder, which has no project (ADR 0076)", async () => {
    const folder = '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'
    usePreferencesStore.setState((state) => ({
      ...state,
      settings: { ...DEFAULT_SETTINGS, projectPath: null },
    }))
    useChatStore.setState({
      activeSessionId: SessionId('chat-1'),
      activeSession: {
        id: SessionId('chat-1'),
        title: 'Split the rent',
        messages: [],
        projectPath: null,
        chatFolderPath: folder,
        createdAt: 1,
        updatedAt: 2,
      },
    })
    mocks.searchWorkspaceFiles.mockResolvedValue([{ path: 'lease.pdf', basename: 'lease.pdf' }])
    renderWithQueryClient(<ProjectFilePicker />)

    const input = screen.getByRole('textbox', { name: "Search this chat's files" })
    fireEvent.click(await screen.findByRole('button', { name: /lease\.pdf/ }))

    expect(mocks.searchWorkspaceFiles).toHaveBeenCalledWith(folder, '', expect.any(Number))
    expect(mocks.openWorkspaceFile).toHaveBeenCalledWith('lease.pdf')
    expect(input).toHaveAttribute('placeholder', "Search this chat's files…")
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/project/i)
  })

  it('tells a new Chat its files appear after the first message', () => {
    usePreferencesStore.setState((state) => ({
      ...state,
      settings: { ...DEFAULT_SETTINGS, projectPath: null },
    }))
    renderWithQueryClient(<ProjectFilePicker />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent("This chat's files appear after its first message.")
    expect(dialog).not.toHaveTextContent(/project/i)
    expect(mocks.searchWorkspaceFiles).not.toHaveBeenCalled()
  })

  // The chat route clears the saved project for a Chat in the background and only logs a failed
  // write: a New chat draft searched the project the person left while it still named it.
  it('tells a New chat draft its files appear after the first message while the saved project lags', () => {
    useChatStore.setState({ draftSession: { projectPath: null } })
    renderWithQueryClient(<ProjectFilePicker />)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent("This chat's files appear after its first message.")
    expect(dialog).not.toHaveTextContent(/project/i)
    expect(mocks.searchWorkspaceFiles).not.toHaveBeenCalled()
  })

  it('does not select or open a file while the project index is loading', async () => {
    let resolveSearch: ((entries: WorkspaceFileEntry[]) => void) | undefined
    mocks.searchWorkspaceFiles.mockReturnValue(
      new Promise<WorkspaceFileEntry[]>((resolve) => {
        resolveSearch = resolve
      }),
    )
    renderWithQueryClient(<ProjectFilePicker />)
    const input = screen.getByRole('textbox', { name: 'Search project files' })

    // The search field, not the dialog's backdrop control, has focus once the dialog opens.
    expect(input).toHaveFocus()
    expect(screen.getByText('Indexing project files…')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(mocks.openWorkspaceFile).not.toHaveBeenCalled()
    await act(async () => resolveSearch?.([]))
  })

  it('does not select or open a file when the search has no matches', async () => {
    mocks.searchWorkspaceFiles.mockResolvedValue([])
    renderWithQueryClient(<ProjectFilePicker />)
    const input = screen.getByRole('textbox', { name: 'Search project files' })
    await vi.waitFor(() => expect(screen.getByText('No matching files.')).toBeInTheDocument())

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(mocks.openWorkspaceFile).not.toHaveBeenCalled()
  })
})
