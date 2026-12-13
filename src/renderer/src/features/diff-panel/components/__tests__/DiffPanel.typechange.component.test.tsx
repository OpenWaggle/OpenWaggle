import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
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

/** A turn that replaced `link.txt` with a symlink, as Git prints it: two sections of one path. */
const TYPE_CHANGE_PATCH = [
  'diff --git a/link.txt b/link.txt',
  'deleted file mode 100644',
  'index ce01362..0000000',
  '--- a/link.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-hello',
  'diff --git a/link.txt b/link.txt',
  'new file mode 120000',
  'index 0000000..4cbb553',
  '--- /dev/null',
  '+++ b/link.txt',
  '@@ -0,0 +1 @@',
  '+target.txt',
  '\\ No newline at end of file',
  'diff --git a/other.txt b/other.txt',
  'index 1111111..2222222 100644',
  '--- a/other.txt',
  '+++ b/other.txt',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  '',
].join('\n')

/*
 * Pierre's CodeView refuses two items of one id, and the panel's error boundary then showed
 * "Diff panel error" with no rows. A Turn's diff is split into files in the renderer, so a file
 * whose type changed in the turn reached it as two rows of one path.
 */
describe('a file whose type changed in a turn', () => {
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
    useDiffScopeStore.setState({
      byThreadKey: {
        'session-a': { kind: 'turn', turnId: 'turn-1', filePath: null, revealRequestId: 0 },
      },
    })
  })

  it('is one card and one tree row, with both sections counted', async () => {
    vi.mocked(api.getTurnDiff).mockResolvedValue({
      turnId: 'turn-1',
      diff: TYPE_CHANGE_PATCH,
      files: [],
      insertions: 2,
      deletions: 2,
    })

    render(
      <DiffPanel
        workingPath={WorkingPath('/repo')}
        repositoryPath={RepositoryPath('/repo')}
        sessionId={SessionId('session-a')}
        onSendMessage={vi.fn()}
      />,
    )

    await screen.findByRole('treeitem', { name: /other\.txt/ })
    const cards = screen.getAllByTestId('card-header').map((card) => card.dataset.cardId)
    expect(cards).toEqual(['diff:link.txt', 'diff:other.txt'])
    expect(screen.getAllByRole('treeitem', { name: /link\.txt/ })).toHaveLength(1)
    expect(screen.getByRole('treeitem', { name: /link\.txt/ })).toHaveTextContent('+1-1')
  })
})
