import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { forgetLoadedDiffs } from '../../hooks/diff-panel-diffs-state'
import { useDiffScopeStore } from '../../state/diff-scope-store'
import { useReviewStore } from '../../state/review-store'
import { DiffPanel } from '../DiffPanel'
import { fileDiff, gitStatus } from './diff-panel.test-harness'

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
const DIRTY_STATUS = gitStatus([
  {
    path: 'src/app.ts',
    status: 'modified',
    staged: false,
    unstaged: true,
    additions: 1,
    deletions: 0,
  },
])
function neverAnswers() {
  return new Promise<never>(() => {})
}

function renderPanel() {
  return render(
    <DiffPanel
      workingPath={WORKING_PATH}
      repositoryPath={RepositoryPath('/repo')}
      onSendMessage={vi.fn()}
    />,
  )
}

/** Opens the panel once, so the working tree's diff is remembered, and leaves it open. */
async function openWithRememberedDiff() {
  const view = renderPanel()
  await screen.findByRole('button', { name: 'select src/app.ts' })
  // From here on every read is still in flight: what shows is the remembered diff, or loading.
  vi.mocked(api.getGitDiff).mockImplementation(neverAnswers)
  return view
}

function commitFromQuickAction() {
  fireEvent.click(screen.getByRole('button', { name: /Commit/ }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Commit message' }), {
    target: { value: 'Ship it' },
  })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Continue' }))
}

const COMMITTED = {
  ok: true,
  action: 'commit',
  branch: { status: 'unchanged', name: 'main' },
  changeRequest: null,
  commit: { commitHash: 'abc123', summary: 'Ship it' },
} as const

/*
 * #547: the diff each scope showed was remembered across a commit, revert or stage made in the
 * panel, so opening it again painted files that no longer differed until the refresh answered.
 */
describe('remembered diffs across actions made in the panel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    forgetLoadedDiffs()
    useGitStore.setState({
      statusByWorkingPath: {
        [WORKING_PATH]: { status: DIRTY_STATUS, isLoading: false, error: null },
      },
    })
    useDiffScopeStore.setState({ byThreadKey: {} })
    useReviewStore.setState({ byReviewKey: {} })
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: [fileDiff()] })
    vi.mocked(api.getGitStatus).mockResolvedValue(DIRTY_STATUS)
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

  it.each([
    {
      action: 'a successful Stage all',
      remembered: false,
      mutation: () => api.stageAllGitChanges,
      run: () => {
        vi.mocked(api.stageAllGitChanges).mockResolvedValue({ ok: true, message: 'Staged.' })
        fireEvent.click(screen.getByRole('button', { name: /Stage all/ }))
      },
    },
    {
      action: 'a successful Revert all',
      remembered: false,
      mutation: () => api.revertAllGitChanges,
      run: () => {
        vi.mocked(api.revertAllGitChanges).mockResolvedValue({ ok: true, message: 'Reverted.' })
        fireEvent.click(screen.getByRole('button', { name: 'Revert all' }))
      },
    },
    {
      action: 'a successful commit',
      remembered: false,
      mutation: () => api.runStackedGitAction,
      run: () => {
        vi.mocked(api.runStackedGitAction).mockResolvedValue(COMMITTED)
        commitFromQuickAction()
      },
    },
    {
      action: 'a commit whose push failed',
      remembered: false,
      mutation: () => api.runStackedGitAction,
      run: () => {
        vi.mocked(api.runStackedGitAction).mockResolvedValue({
          ok: false,
          phase: 'push',
          code: 'push-failed',
          message: 'Push rejected.',
          commit: COMMITTED.commit,
        })
        commitFromQuickAction()
      },
    },
    {
      // It may have staged part of the tree before it failed.
      action: 'a failed Stage all',
      remembered: false,
      mutation: () => api.stageAllGitChanges,
      run: () => {
        vi.mocked(api.stageAllGitChanges).mockResolvedValue({
          ok: false,
          code: 'unknown',
          message: 'Could not stage.',
        })
        fireEvent.click(screen.getByRole('button', { name: /Stage all/ }))
      },
    },
    {
      action: 'a cancelled Revert all',
      remembered: true,
      mutation: () => api.revertAllGitChanges,
      run: () => {
        vi.mocked(api.revertAllGitChanges).mockResolvedValue({
          ok: false,
          code: 'cancelled',
          message: 'Revert all cancelled.',
        })
        fireEvent.click(screen.getByRole('button', { name: 'Revert all' }))
      },
    },
  ])('a revisit after $action shows the remembered diff: $remembered', async (row) => {
    const view = await openWithRememberedDiff()

    row.run()
    await waitFor(() => expect(row.mutation()).toHaveBeenCalled())
    // Let the answer settle, and the refresh behind it start.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    view.unmount()
    renderPanel()

    expect(screen.queryByRole('button', { name: 'select src/app.ts' }) !== null).toBe(
      row.remembered,
    )
    expect(screen.queryByLabelText('Loading') !== null).toBe(!row.remembered)
  })

  /* Q4 on #547: the refresh behind a remembered diff never disables the panel's own actions. */
  it('keeps Stage all and Revert all enabled while a remembered diff refreshes', async () => {
    const view = await openWithRememberedDiff()
    view.unmount()
    // A revisit that knows nothing of the tree yet but its remembered diff.
    useGitStore.setState({ statusByWorkingPath: {} })
    vi.mocked(api.getGitStatus).mockImplementation(neverAnswers)

    renderPanel()

    expect(screen.getByRole('button', { name: 'select src/app.ts' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Stage all/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Revert all' })).toBeEnabled()
  })
})
