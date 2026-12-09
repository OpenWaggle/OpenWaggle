import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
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
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    stageAllGitChanges: vi.fn(),
    revertAllGitChanges: vi.fn(),
    showConfirm: vi.fn(),
  }),
}))

/* The working-tree diff's untracked rows and its not-listed count reach the Changes tree (Question 32). */
describe('untracked files in the Changes panel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(api.listGitBranches).mockResolvedValue({ currentBranch: 'main', branches: [] })
    vi.mocked(api.listTurnCheckpoints).mockResolvedValue([])
    useGitStore.setState({ statusByWorkingPath: {} })
    useReviewStore.setState({ byReviewKey: {} })
  })

  it('lists untracked rows with their reasons and counts the files not listed', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: [
        {
          path: 'notes.md',
          additions: 1,
          deletions: 0,
          diff: 'diff --git a/notes.md b/notes.md\nnew file mode 100644\n--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1 @@\n+hello\n',
        },
        {
          path: 'dump.sql',
          additions: 90_000,
          deletions: 0,
          omitted: 'too-large',
          diff: 'diff --git a/dump.sql b/dump.sql\nnew file mode 100644\n',
        },
      ],
      untrackedNotListed: 42,
    })

    render(
      <DiffPanel
        workingPath={WorkingPath('/repo')}
        repositoryPath={RepositoryPath('/repo')}
        onSendMessage={vi.fn()}
      />,
    )

    expect(await screen.findByText('42 more untracked files not listed')).toBeInTheDocument()
    expect(await screen.findByRole('treeitem', { name: /notes\.md/ })).toHaveTextContent('+1')
    expect(screen.getByRole('treeitem', { name: /dump\.sql/ })).toHaveTextContent(
      'Too large to show',
    )
  })
})
