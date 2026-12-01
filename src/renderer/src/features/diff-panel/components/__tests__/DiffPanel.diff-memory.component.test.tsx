import { RepositoryPath, WorkingPath } from '@shared/types/brand'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { stopFeedingDiffMemory } from '../../hooks/diff-memory-feed'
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

/** Main's `git:working-tree-changed` broadcast, as the preload delivers it to every window. */
const treeChangeListeners = vi.hoisted(
  () => new Set<(payload: { readonly workingPath: string }) => void>(),
)

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitDiff: vi.fn(),
    getGitBranchDiff: vi.fn(),
    getGitStatus: vi.fn(),
    listGitBranches: vi.fn(),
    listTurnCheckpoints: vi.fn(),
    getLocalVcsStatus: vi.fn(),
    getRemoteVcsStatus: vi.fn(),
    showConfirm: vi.fn(),
    onGitWorkingTreeChanged: vi.fn(),
  }),
}))

function subscribeTreeChanges(listener: (payload: { readonly workingPath: string }) => void) {
  treeChangeListeners.add(listener)
  return () => {
    treeChangeListeners.delete(listener)
  }
}

function broadcastTreeChanged(workingPath: string) {
  act(() => {
    for (const listener of treeChangeListeners) listener({ workingPath })
  })
}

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

/*
 * #547: the diff each scope showed was remembered across a commit, revert or stage made in the
 * app, so opening the panel again painted files that no longer differed until the refresh answered.
 */
describe('remembered diffs across changes made in the app', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    forgetLoadedDiffs()
    vi.mocked(api.onGitWorkingTreeChanged).mockImplementation(subscribeTreeChanges)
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

  /*
   * Main broadcasts after every mutation it runs for any window: a Header or Summary commit, a
   * revert or stage, a checkout. The panel may be closed when it happens.
   */
  it.each([
    { changed: '/repo', remembered: false },
    { changed: '/elsewhere', remembered: true },
  ])(
    'the next open after a change to $changed shows the remembered diff: $remembered',
    async (row) => {
      const view = await openWithRememberedDiff()
      view.unmount()

      broadcastTreeChanged(row.changed)
      renderPanel()

      expect(screen.queryByRole('button', { name: 'select src/app.ts' }) !== null).toBe(
        row.remembered,
      )
      expect(screen.queryByLabelText('Loading') !== null).toBe(!row.remembered)
    },
  )

  it('listens once from the first remembered diff and keeps listening after the panel closes', async () => {
    expect(treeChangeListeners.size).toBe(0)
    const view = await openWithRememberedDiff()
    view.unmount()
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: [fileDiff()] })
    await openWithRememberedDiff()
    expect(treeChangeListeners.size).toBe(1)

    stopFeedingDiffMemory()

    expect(treeChangeListeners.size).toBe(0)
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
