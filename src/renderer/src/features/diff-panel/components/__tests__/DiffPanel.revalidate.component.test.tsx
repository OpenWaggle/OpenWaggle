import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { useDiffScopeStore } from '../../state/diff-scope-store'
import { useReviewStore } from '../../state/review-store'
import { DiffPanel } from '../DiffPanel'
import { fileDiff, gitStatus, SAMPLE_DIFF } from './diff-panel.test-harness'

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
    stageAllGitChanges: vi.fn(),
    revertAllGitChanges: vi.fn(),
    runStackedGitAction: vi.fn(),
    getLocalVcsStatus: vi.fn(),
    getRemoteVcsStatus: vi.fn(),
    showConfirm: vi.fn(),
  }),
}))

const WORKING_PATH = WorkingPath('/repo')

function renderPanel(refreshToken: number) {
  return render(
    <DiffPanel
      workingPath={WORKING_PATH}
      repositoryPath={RepositoryPath('/repo')}
      onSendMessage={vi.fn()}
      refreshToken={refreshToken}
    />,
  )
}

/** One file's patch, named for its own path so each file renders as itself. */
function diffFor(path: string, line = 'new line') {
  return {
    path,
    diff: SAMPLE_DIFF.replaceAll('src/app.ts', path).replace('+new line', `+${line}`),
    additions: 1,
    deletions: 1,
  }
}

function rerenderPanel(view: ReturnType<typeof render>, refreshToken: number) {
  view.rerender(
    <DiffPanel
      workingPath={WORKING_PATH}
      repositoryPath={RepositoryPath('/repo')}
      onSendMessage={vi.fn()}
      refreshToken={refreshToken}
    />,
  )
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

/**
 * Every turn end, working-tree broadcast and focus refreshes the diff. The refresh used to show
 * the loading spinner, which unmounted the diff: the panel flashed and the reader was thrown back
 * to the top of a long review.
 */
describe('diff refresh in place', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useGitStore.setState({
      statusByWorkingPath: {
        [WORKING_PATH]: {
          status: gitStatus([
            {
              path: 'src/app.ts',
              status: 'modified',
              staged: false,
              unstaged: true,
              additions: 1,
              deletions: 0,
            },
          ]),
          isLoading: false,
          error: null,
        },
      },
    })
    useDiffScopeStore.setState({ byThreadKey: {} })
    useReviewStore.setState({ byReviewKey: {} })
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: [fileDiff()] })
    // The panel loads this itself; it must match the seeded store slice - the same working tree.
    vi.mocked(api.getGitStatus).mockResolvedValue(
      gitStatus([
        {
          path: 'src/app.ts',
          status: 'modified',
          staged: false,
          unstaged: true,
          additions: 1,
          deletions: 0,
        },
      ]),
    )
    vi.mocked(api.listGitBranches).mockResolvedValue({ currentBranch: 'main', branches: [] })
    vi.mocked(api.listTurnCheckpoints).mockResolvedValue([])
    vi.mocked(api.getLocalVcsStatus).mockResolvedValue({
      ok: true,
      status: {
        isRepo: true,
        sourceControlProvider: null,
        sourceControlHost: null,
        sourceControlAttention: null,
        sourceControlRepositoryUrl: null,
        hasPrimaryRemote: false,
        isDefaultRef: false,
        pushTargetRef: 'feature/x',
        pushTargetIsDefaultRef: false,
        refName: 'feature/x',
        hasWorkingTreeChanges: true,
        workingTree: { files: [], insertions: 0, deletions: 0 },
      },
    })
    vi.mocked(api.getRemoteVcsStatus).mockResolvedValue({
      ok: false,
      code: 'not-a-repo',
      message: 'n/a',
    })
  })

  it('keeps the diff mounted, with no spinner, while a refresh reads', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: [diffFor('src/app.ts')] })
    const view = renderPanel(1)
    const codeView = await screen.findByTestId('code-view')
    const read = deferred<Awaited<ReturnType<typeof api.getGitDiff>>>()
    vi.mocked(api.getGitDiff).mockReturnValue(read.promise)

    rerenderPanel(view, 2)
    await waitFor(() => expect(api.getGitDiff).toHaveBeenCalledTimes(2))

    expect(screen.getByTestId('code-view')).toBe(codeView)
    expect(screen.queryByLabelText('Loading')).toBeNull()

    await act(async () => {
      read.resolve({ ok: true, files: [diffFor('src/app.ts'), diffFor('src/added.ts')] })
    })
    expect(screen.getByTestId('code-view')).toBe(codeView)
    expect(screen.getByRole('button', { name: 'select src/added.ts' })).toBeInTheDocument()
  })

  it('keeps a long diff mounted while a refresh with a changed file is prepared', async () => {
    const paths = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts']
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: paths.map((p) => diffFor(p)) })
    const view = renderPanel(1)
    await screen.findByRole('button', { name: 'select f.ts' })
    const codeView = screen.getByTestId('code-view')
    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: paths.map((p) => diffFor(p, p === 'c.ts' ? 'edited again' : 'new line')),
    })

    rerenderPanel(view, 2)
    await waitFor(() => expect(api.getGitDiff).toHaveBeenCalledTimes(2))
    for (let step = 0; step < 10; step += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(screen.getByTestId('code-view')).toBe(codeView)
      expect(screen.queryByLabelText('Loading')).toBeNull()
    }
  })
})
