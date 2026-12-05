import { SessionId } from '@shared/types/brand'
import type { OpenWaggleWorkspaceFilesApi } from '@shared/types/openwaggle-workspace-files-api'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { setWorkspaceLanguageAssociation } from '@/features/workspace-files/lib/workspace-language-associations'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => {
  const state: {
    cancelWorkspaceContentSearch: Mock<OpenWaggleWorkspaceFilesApi['cancelWorkspaceContentSearch']>
    openWorkspaceFile: Mock
    searchWorkspaceContent: Mock<OpenWaggleWorkspaceFilesApi['searchWorkspaceContent']>
    workingPath: string | null
  } = {
    cancelWorkspaceContentSearch: vi.fn(),
    openWorkspaceFile: vi.fn(),
    searchWorkspaceContent: vi.fn(),
    workingPath: '/project',
  }
  // The fire-and-forget cancel of a settling query must return a promise like the bridge does.
  state.cancelWorkspaceContentSearch.mockResolvedValue(undefined)
  return state
})

vi.mock('@/features/git/hooks', () => ({
  useActiveWorkingPath: () => mocks.workingPath,
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    cancelWorkspaceContentSearch: mocks.cancelWorkspaceContentSearch,
    searchWorkspaceContent: mocks.searchWorkspaceContent,
  },
}))

vi.mock('@/features/workspace-files/hooks', () => ({
  useOpenWorkspaceFile: () => mocks.openWorkspaceFile,
}))

import { ProjectContentSearch } from '../ProjectContentSearch'

describe('ProjectContentSearch query scheduling', () => {
  beforeAll(() => {
    installModalDialogStub()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    mocks.workingPath = '/project'
    useChatStore.setState({ activeSessionId: null, activeSession: null })
    usePreferencesStore.setState((state) => ({
      ...state,
      settings: { ...DEFAULT_SETTINGS, projectPath: '/project' },
    }))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('queries only the settled burst and cannot open stale results before the next query settles', async () => {
    vi.useFakeTimers()
    mocks.searchWorkspaceContent.mockImplementation(async (_projectPath: string, query: string) => [
      {
        path: `${query}.ts`,
        basename: `${query}.ts`,
        lineNumber: 1,
        lineText: query,
        matchStart: 0,
        matchLength: query.length,
      },
    ])
    renderWithQueryClient(<ProjectContentSearch />)
    const input = screen.getByRole('textbox', { name: 'Search project contents' })
    // The search field, not the dialog's backdrop control, has focus once the dialog opens.
    expect(input).toHaveFocus()

    fireEvent.change(input, { target: { value: 'o' } })
    fireEvent.change(input, { target: { value: 'ol' } })
    fireEvent.change(input, { target: { value: 'old' } })
    await act(() => vi.advanceTimersByTimeAsync(200))
    await vi.waitFor(() => expect(screen.getByText('old.ts')).toBeInTheDocument())
    expect(screen.getByLabelText('Matching source from old.ts')).toHaveTextContent('old')
    expect(
      screen
        .getByLabelText('Matching source from old.ts')
        .querySelector('[data-syntax-language="typescript"]'),
    ).toBeTruthy()
    expect(mocks.searchWorkspaceContent).toHaveBeenCalledTimes(1)
    expect(mocks.searchWorkspaceContent).toHaveBeenLastCalledWith('/project', 'old', 200)

    fireEvent.change(input, { target: { value: 'new' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(mocks.openWorkspaceFile).not.toHaveBeenCalled()
    expect(screen.queryByText('old.ts')).not.toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(200))
    await vi.waitFor(() => expect(screen.getByText('new.ts')).toBeInTheDocument())
    expect(mocks.searchWorkspaceContent).toHaveBeenCalledTimes(2)
    expect(mocks.searchWorkspaceContent).toHaveBeenLastCalledWith('/project', 'new', 200)
  })

  it("searches a Chat's own folder, which has no project (ADR 0076)", async () => {
    const folder = '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'
    mocks.workingPath = null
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
    mocks.searchWorkspaceContent.mockResolvedValue([
      {
        path: 'notes.md',
        basename: 'notes.md',
        lineNumber: 3,
        lineText: 'rent is due',
        matchStart: 0,
        matchLength: 4,
      },
    ])
    renderWithQueryClient(<ProjectContentSearch />)
    const dialog = screen.getByRole('dialog')
    const input = screen.getByRole('textbox', { name: 'Search chat contents' })
    expect(dialog).toHaveTextContent("Type to search text across this chat's files.")

    fireEvent.change(input, { target: { value: 'rent' } })

    await vi.waitFor(() => expect(screen.getByText('notes.md')).toBeInTheDocument())
    expect(mocks.searchWorkspaceContent).toHaveBeenLastCalledWith(folder, 'rent', 200)
    expect(input).toHaveAttribute('placeholder', "Search text across this chat's files…")
    expect(dialog).not.toHaveTextContent(/project/i)
  })

  it('tells a new Chat its files appear after the first message', () => {
    mocks.workingPath = null
    usePreferencesStore.setState((state) => ({
      ...state,
      settings: { ...DEFAULT_SETTINGS, projectPath: null },
    }))
    renderWithQueryClient(<ProjectContentSearch />)

    const dialog = screen.getByRole('dialog')
    expect(screen.getByRole('textbox', { name: 'Search chat contents' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent("This chat's files appear after its first message.")
    expect(dialog).not.toHaveTextContent(/project/i)
  })

  it('cancels project content work when the query is cleared and when the search closes', () => {
    const view = renderWithQueryClient(<ProjectContentSearch />)
    const input = screen.getByRole('textbox', { name: 'Search project contents' })
    mocks.cancelWorkspaceContentSearch.mockClear()

    fireEvent.change(input, { target: { value: 'needle' } })
    fireEvent.change(input, { target: { value: '' } })

    expect(mocks.cancelWorkspaceContentSearch).toHaveBeenCalledWith('/project')
    mocks.cancelWorkspaceContentSearch.mockClear()

    view.unmount()

    expect(mocks.cancelWorkspaceContentSearch).toHaveBeenCalledWith('/project')
  })

  it('keeps offscreen result snippets plain until they approach the viewport', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        disconnect() {}
        observe() {}
      },
    )
    mocks.searchWorkspaceContent.mockResolvedValue(
      Array.from({ length: 200 }, (_, index) => ({
        path: `src/result-${String(index)}.ts`,
        basename: `result-${String(index)}.ts`,
        lineNumber: index + 1,
        lineText: `const result${String(index)} = true`,
        matchStart: 6,
        matchLength: 6,
      })),
    )
    const { container } = renderWithQueryClient(<ProjectContentSearch />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search project contents' }), {
      target: { value: 'result' },
    })
    await act(() => vi.advanceTimersByTimeAsync(200))
    await vi.waitFor(() => expect(screen.getByText('src/result-199.ts')).toBeInTheDocument())

    expect(container.querySelectorAll('[data-syntax-language]')).toHaveLength(0)
    expect(screen.getAllByText(/const result\d+ = true/u)).toHaveLength(200)
  })

  it('resolves search highlighting from the active worktree association', async () => {
    vi.useFakeTimers()
    mocks.workingPath = '/worktree-a'
    setWorkspaceLanguageAssociation(window.localStorage, '/worktree-a', 'src/example.ts', 'python')
    setWorkspaceLanguageAssociation(window.localStorage, '/project', 'src/example.ts', 'typescript')
    mocks.searchWorkspaceContent.mockResolvedValue([
      {
        path: 'src/example.ts',
        basename: 'example.ts',
        lineNumber: 1,
        lineText: 'value = 42',
        matchStart: 0,
        matchLength: 5,
      },
    ])

    renderWithQueryClient(<ProjectContentSearch />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search project contents' }), {
      target: { value: 'value' },
    })
    await act(() => vi.advanceTimersByTimeAsync(200))

    await vi.waitFor(() =>
      expect(
        screen
          .getByLabelText('Matching source from src/example.ts')
          .querySelector('[data-syntax-language="python"]'),
      ).toBeTruthy(),
    )
    expect(mocks.searchWorkspaceContent).toHaveBeenCalledWith('/worktree-a', 'value', 200)
  })
})
