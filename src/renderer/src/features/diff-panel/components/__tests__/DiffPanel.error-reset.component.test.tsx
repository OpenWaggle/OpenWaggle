import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadChatDiffPane } from '@/features/chat/components'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { fileDiff, gitStatus } from './diff-panel.test-harness'

// Pierre's code view measures what jsdom cannot lay out; its stand-in throws on two items of one
// id, as Pierre's does.
vi.mock('@pierre/diffs/react', async () => ({
  CodeView: (await import('./diff-panel.test-harness')).StubCodeView,
  WorkerPoolContextProvider: (await import('./diff-panel.test-harness'))
    .StubWorkerPoolContextProvider,
  useWorkerPool: () => undefined,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitDiff: vi.fn(),
    getGitBranchDiff: vi.fn(),
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    listTurnCheckpoints: vi.fn(),
    getLocalVcsStatus: vi.fn(),
    getRemoteVcsStatus: vi.fn(),
  }),
}))

/** Checkouts whose diff answer lists one path twice, which the code view throws on. */
const broken = new Set<string>()

const CHANGED = [
  {
    path: 'src/app.ts',
    status: 'modified' as const,
    staged: false,
    unstaged: true,
    additions: 1,
    deletions: 1,
  },
]

/** The Changes panel as the chat route shows it, around the real diff panel. */
let ChatDiffPane: Awaited<ReturnType<typeof loadChatDiffPane>>['default']

function pane(sessionId: string, path: string) {
  const section = {
    session: null,
    workingPath: WorkingPath(path),
    repositoryPath: RepositoryPath(path),
    sessionId: SessionId(sessionId),
    onSendMessage: async () => {},
  }
  return <ChatDiffPane section={section} onClose={vi.fn()} />
}

async function shownError() {
  return screen.findByRole('alert')
}

async function shownDiff() {
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  return screen.findByTestId('code-view')
}

/*
 * Item 5: once the Diff panel's boundary caught a render error for one Session, every other
 * Session, project or checkout showed the same error screen until Retry was clicked.
 */
describe('ChatDiffPane error boundary', () => {
  beforeAll(async () => {
    ChatDiffPane = (await loadChatDiffPane()).default
  })
  beforeEach(() => {
    vi.resetAllMocks()
    broken.clear()
    useUIStore.setState({ diffRefreshKey: 1 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(api.getGitDiff).mockImplementation(async (workingPath) => ({
      ok: true,
      files: broken.has(workingPath) ? [fileDiff(), fileDiff()] : [fileDiff()],
    }))
    vi.mocked(api.getGitStatus).mockResolvedValue(gitStatus(CHANGED))
    vi.mocked(api.listGitBranches).mockResolvedValue({ currentBranch: 'main', branches: [] })
    vi.mocked(api.listTurnCheckpoints).mockResolvedValue([])
    vi.mocked(api.getLocalVcsStatus).mockResolvedValue({
      ok: false,
      code: 'not-a-repo',
      message: 'n/a',
    })
    vi.mocked(api.getRemoteVcsStatus).mockResolvedValue({
      ok: false,
      code: 'not-a-repo',
      message: 'n/a',
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the next Session’s diff after a Session whose diff failed', async () => {
    broken.add('/worktree-a')
    const { rerender } = render(pane('session-a', '/worktree-a'))
    expect(await shownError()).toHaveTextContent('duplicate id')

    rerender(pane('session-b', '/worktree-b'))

    expect(await shownDiff()).toHaveTextContent('src/app.ts')
  })

  it('shows another checkout of the same Session after its diff failed', async () => {
    broken.add('/worktree-a')
    const { rerender } = render(pane('session-a', '/worktree-a'))
    await shownError()

    rerender(pane('session-a', '/repo'))

    expect(await shownDiff()).toHaveTextContent('src/app.ts')
  })

  it('still catches a new Session’s own error, and Retry still renders again', async () => {
    broken.add('/worktree-b')
    const { rerender } = render(pane('session-a', '/worktree-a'))
    await shownDiff()

    rerender(pane('session-b', '/worktree-b'))
    expect(await shownError()).toHaveTextContent('duplicate id')

    // The checkout's next answer lists the path once.
    broken.clear()
    useUIStore.setState({ diffRefreshKey: 2 })
    rerender(pane('session-b', '/worktree-b'))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await shownDiff()).toHaveTextContent('src/app.ts')
  })

  it('keeps the error screen on a refresh of the same Session, and the panel on a refetch', async () => {
    broken.add('/worktree-a')
    const { rerender } = render(pane('session-a', '/worktree-a'))
    await shownError()
    useUIStore.setState({ diffRefreshKey: 2 })
    rerender(pane('session-a', '/worktree-a'))
    expect(screen.getByRole('alert')).toBeInTheDocument()

    broken.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    const codeView = await shownDiff()
    const reads = vi.mocked(api.getGitDiff).mock.calls.length
    act(() => useUIStore.setState({ diffRefreshKey: 3 }))
    rerender(pane('session-a', '/worktree-a'))

    // The refetch ran into the same code view: the panel was not remounted.
    await waitFor(() => expect(api.getGitDiff).toHaveBeenCalledTimes(reads + 1))
    expect(screen.getByTestId('code-view')).toBe(codeView)
  })
})
