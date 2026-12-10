import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import { RENAMED_AND_EDITED_DIFF } from '@shared/utils/__tests__/git-section-paths.test-fixtures'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { useDiffScopeStore } from '../../state/diff-scope-store'
import { useReviewStore } from '../../state/review-store'
import { DiffPanel } from '../DiffPanel'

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
    listTurnCheckpoints: vi.fn(),
    getTurnDiff: vi.fn(),
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
  }),
}))

const SESSION = 'session-a'

function renderPanel() {
  render(
    <DiffPanel
      workingPath={WorkingPath('/repo')}
      repositoryPath={RepositoryPath('/repo')}
      sessionId={SessionId(SESSION)}
      onSendMessage={vi.fn()}
    />,
  )
}

/** The Turns tab, showing a Turn whose stored diff is `diff`. */
function showTurn(diff: string) {
  useDiffScopeStore.setState({
    byThreadKey: {
      [SESSION]: { kind: 'turn', turnId: 'turn-1', filePath: null, revealRequestId: 0 },
    },
  })
  vi.mocked(api.getTurnDiff).mockResolvedValue({
    turnId: 'turn-1',
    diff,
    files: [],
    insertions: 0,
    deletions: 0,
  })
}

describe('rows of the Turns and Branch tabs', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(api.listGitBranches).mockResolvedValue({ currentBranch: 'main', branches: [] })
    vi.mocked(api.listTurnCheckpoints).mockResolvedValue([])
    vi.mocked(api.getGitStatus).mockResolvedValue({
      branch: 'main',
      additions: 0,
      deletions: 0,
      filesChanged: 0,
      changedFiles: [],
      clean: true,
      ahead: 0,
      behind: 0,
    })
    useGitStore.setState({ statusByWorkingPath: {} })
    useReviewStore.setState({ byReviewKey: {} })
  })

  // The Turn named the file by its --- line, the old path; the other tabs name the new one.
  it('names a file renamed and edited in a Turn by its new path', async () => {
    showTurn(RENAMED_AND_EDITED_DIFF)
    renderPanel()

    const row = await screen.findByRole('treeitem', { name: /new\.txt/ })
    expect(row).toHaveTextContent('+1-1')
    expect(screen.queryByRole('treeitem', { name: /old\.txt/ })).toBeNull()
    const cards = screen.getAllByTestId('card-header').map((card) => card.dataset.cardId)
    expect(cards).toEqual(['diff:new.txt'])
  })
})
