import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import {
  BINARY_MODIFIED_DIFF,
  NEW_BINARY_DIFF,
} from '@shared/utils/__tests__/binary-type-change.test-fixtures'
import { RENAMED_AND_EDITED_DIFF } from '@shared/utils/__tests__/git-section-paths.test-fixtures'
import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { codeViewItemId } from '../../lib/code-view-items'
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

  /*
   * The Working tree shows a binary file as a "Binary" card with its badge; a Turn showed a binary
   * file changed in place as a diff without lines. Derived when the stored patch is read.
   */
  it('shows a binary file of a Turn as the Working tree does', async () => {
    showTurn(`${BINARY_MODIFIED_DIFF}${NEW_BINARY_DIFF}`)
    renderPanel()

    await screen.findByRole('treeitem', { name: /plain\.dat/ })
    const headers = screen.getAllByTestId('card-header')
    const header = (path: string) => {
      const found = headers.find((element) => element.dataset.cardId === codeViewItemId(path))
      if (found === undefined) throw new Error(`No card for ${path}`)
      return found
    }
    for (const [path, status, letter] of [
      ['plain.dat', 'modified', 'M'],
      ['n.dat', 'added', 'A'],
    ] as const) {
      expect(header(path)).toHaveTextContent('Binary')
      expect(within(header(path)).getByRole('img', { name: status })).toHaveTextContent(letter)
      expect(within(screen.getByRole('treeitem', { name: path })).getByText('Binary')).toBeVisible()
    }
  })
})
