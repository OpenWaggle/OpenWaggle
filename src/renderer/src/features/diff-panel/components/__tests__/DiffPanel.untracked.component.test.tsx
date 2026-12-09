import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { useReviewStore } from '../../state/review-store'
import { codeViewItemId } from '../../lib/code-view-items'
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

function renderPanel() {
  return render(
    <DiffPanel
      workingPath={WorkingPath('/repo')}
      repositoryPath={RepositoryPath('/repo')}
      onSendMessage={vi.fn()}
    />,
  )
}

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

    renderPanel()

    expect(await screen.findByText('42 more untracked files not listed')).toBeInTheDocument()
    expect(await screen.findByRole('treeitem', { name: /notes\.md/ })).toHaveTextContent('+1')
    expect(screen.getByRole('treeitem', { name: /dump\.sql/ })).toHaveTextContent(
      'Too large to show',
    )
  })

  it('opens a nested repository when its row is clicked', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: [
        {
          path: 'vendor/',
          additions: 0,
          deletions: 0,
          omitted: 'nested-repository',
          diff: 'diff --git a/vendor/ b/vendor/\nnew file mode 160000\n',
        },
      ],
    })
    renderPanel()

    fireEvent.click(await screen.findByRole('treeitem', { name: /vendor/ }))

    await waitFor(() =>
      expect(screen.getByTestId('code-view')).toHaveAttribute(
        'data-scrolled-item-id',
        codeViewItemId('vendor/'),
      ),
    )
  })

  it('says on each card without lines why, with the counts the tree gives it', async () => {
    const omitted = [
      ['big.txt', 'too-large', 300_000, 'Too large to show'],
      ['image.png', 'binary', 0, 'Binary'],
      ['locked.txt', 'unreadable', 0, 'Could not be read'],
      ['nested/', 'nested-repository', 0, 'Nested repository'],
    ] as const
    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: omitted.map(([path, reason, additions]) => ({
        path,
        additions,
        deletions: 0,
        omitted: reason,
        diff: `diff --git a/${path} b/${path}\nnew file mode 100644\n`,
      })),
    })
    renderPanel()

    await screen.findByRole('treeitem', { name: /big\.txt/ })
    const headers = await screen.findAllByTestId('card-header')
    const header = (path: string) =>
      headers.find((element) => element.dataset.cardId === codeViewItemId(path))
    for (const [path, , additions, label] of omitted) {
      expect(header(path)).toHaveTextContent(label)
      expect(header(path)).not.toHaveTextContent('-0')
      if (additions > 0) expect(header(path)).toHaveTextContent(`+${String(additions)}`)
    }
  })

  it('says on a card without lines that its file was deleted, or renamed and from what', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: [
        {
          path: 'logo.png',
          additions: 0,
          deletions: 0,
          omitted: 'binary',
          diff: 'diff --git a/logo.png b/logo.png\ndeleted file mode 100644\nindex 1234567..0000000\n',
        },
        {
          path: 'data/new.csv',
          additions: 3,
          deletions: 1,
          omitted: 'too-large',
          diff: 'diff --git a/data/old.csv b/data/new.csv\nsimilarity index 90%\nrename from data/old.csv\nrename to data/new.csv\nindex 1234567..89abcde 100644\n',
        },
      ],
    })
    renderPanel()

    await screen.findByRole('treeitem', { name: /logo\.png/ })
    const headers = await screen.findAllByTestId('card-header')
    const header = (path: string) => {
      const found = headers.find((element) => element.dataset.cardId === codeViewItemId(path))
      if (found === undefined) throw new Error(`No card for ${path}`)
      return found
    }
    expect(within(header('logo.png')).getByRole('img', { name: 'deleted' })).toHaveTextContent('D')
    expect(header('logo.png')).toHaveTextContent('Binary')
    expect(within(header('data/new.csv')).getByText('Renamed from data/old.csv')).toBeVisible()
    expect(header('data/new.csv')).toHaveTextContent('+3')
    expect(header('data/new.csv')).toHaveTextContent('-1')
  })

  it('says when the untracked files could not be listed', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: [], untrackedUnavailable: true })
    renderPanel()

    expect(await screen.findByText('Untracked files could not be listed')).toBeInTheDocument()
  })
})
