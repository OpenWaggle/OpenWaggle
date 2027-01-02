import { RepositoryPath, SessionId, WorkingPath } from '@shared/types/brand'
import type { GitDiffResult } from '@shared/types/git'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { useDiffScopeStore } from '../../state/diff-scope-store'
import { reviewKeyFor, selectReviewThread, useReviewStore } from '../../state/review-store'
import { DiffPanel } from '../DiffPanel'
import { gitStatus, SAMPLE_DIFF, type StubCodeViewProps } from './diff-panel.test-harness'

/** The file names of every item list Pierre was handed, in render order. */
const codeViewRenders = vi.hoisted(() => {
  const renders: string[][] = []
  return renders
})

vi.mock('@pierre/diffs/react', async () => {
  const harness = await import('./diff-panel.test-harness')
  return {
    CodeView: (props: StubCodeViewProps) => {
      codeViewRenders.push(props.items.map((item) => item.fileDiff?.name ?? item.file?.name ?? ''))
      return <harness.StubCodeView {...props} />
    },
    WorkerPoolContextProvider: harness.StubWorkerPoolContextProvider,
    useWorkerPool: () => undefined,
  }
})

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

const WORKING_PATH = WorkingPath('/repo')

/** `count` files under `prefix`, each with its own patch; `line` is the added line. */
function filesOf(prefix: string, count: number, line = 'new line') {
  return Array.from({ length: count }, (_, index) => {
    const path = `src/${prefix}-${String(index)}.ts`
    return {
      path,
      diff: SAMPLE_DIFF.replaceAll('src/app.ts', path).replace('+new line', `+${line}`),
      additions: 1,
      deletions: 1,
    }
  })
}

function deferredDiff() {
  let resolve: (value: GitDiffResult) => void = () => {}
  const promise = new Promise<GitDiffResult>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function panel(props: { readonly refreshToken: number; readonly sessionId?: SessionId }) {
  return (
    <DiffPanel
      workingPath={WORKING_PATH}
      repositoryPath={RepositoryPath('/repo')}
      onSendMessage={vi.fn()}
      refreshToken={props.refreshToken}
      sessionId={props.sessionId ?? null}
    />
  )
}

/** Let the progressive build take one more step. */
async function nextTask() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** Large diffs (over the synchronous budget) are prepared in slices across renderer tasks. */
describe('progressive diff preparation in the panel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    codeViewRenders.length = 0
    useGitStore.setState({
      statusByWorkingPath: {
        [WORKING_PATH]: { status: gitStatus([]), isLoading: false, error: null },
      },
    })
    useDiffScopeStore.setState({ byThreadKey: {} })
    useReviewStore.setState({ byReviewKey: {} })
    vi.mocked(api.getGitStatus).mockResolvedValue(gitStatus([]))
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

  it('never prepares a working-tree file under Branch when the switch lands mid-build', async () => {
    // Each build step waits on a timer; faked, the switch lands mid-build however loaded the machine.
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: filesOf('unstaged', 12) })
      const branchRead = deferredDiff()
      vi.mocked(api.getGitBranchDiff).mockReturnValue(branchRead.promise)
      render(panel({ refreshToken: 0 }))
      for (let step = 0; step < 20 && codeViewRenders.length === 0; step += 1) {
        await act(() => vi.advanceTimersToNextTimerAsync())
      }
      // The working tree's first slice is on screen, the rest still being prepared.
      expect(screen.getByRole('button', { name: 'select src/unstaged-0.ts' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'select src/unstaged-11.ts' })).toBeNull()

      const switchedAt = codeViewRenders.length
      fireEvent.click(screen.getByRole('button', { name: 'Branch' }))
      await act(async () => {
        branchRead.resolve({ ok: true, files: filesOf('branch', 12) })
      })
      const lastBranchFile = { name: 'select src/branch-11.ts' }
      for (let step = 0; step < 20 && !screen.queryByRole('button', lastBranchFile); step += 1) {
        await act(() => vi.advanceTimersToNextTimerAsync())
      }

      expect(screen.getByRole('button', lastBranchFile)).toBeInTheDocument()
      const underBranch = codeViewRenders.slice(switchedAt).flat()
      expect(underBranch.filter((path) => path.includes('unstaged'))).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  /*
   * #540: while the last prepared items stayed on screen during a large refresh, a comment took its
   * snippet from the refreshed patch of the same file, which the reader had not seen yet.
   */
  it('quotes the patch on screen in a comment written while a refresh is prepared', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: filesOf('file', 30) })
    const view = render(panel({ refreshToken: 0 }))
    // More than AUTO_COLLAPSE_FILE_THRESHOLD files auto-collapse initially; expand the first file.
    await screen.findByRole('button', { name: 'Expand src/file-29.ts' })
    fireEvent.click(screen.getByRole('button', { name: 'Expand src/file-0.ts' }))
    await screen.findByRole('button', { name: 'select src/file-0.ts' })
    const refresh = deferredDiff()
    vi.mocked(api.getGitDiff).mockReturnValue(refresh.promise)
    view.rerender(panel({ refreshToken: 1 }))
    await act(async () => {
      refresh.resolve({ ok: true, files: filesOf('file', 30, 'refreshed line') })
    })

    fireEvent.click(screen.getByRole('button', { name: 'select src/file-0.ts' }))
    fireEvent.change(screen.getByPlaceholderText('Leave feedback on this change…'), {
      target: { value: 'Why this line?' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start a review' }))

    const reviewKey = reviewKeyFor(WORKING_PATH, { kind: 'all', baseRef: null })
    const [comment] = selectReviewThread(useReviewStore.getState(), reviewKey).comments
    expect(comment?.diff).toContain('+new line')
    expect(comment?.diff).not.toContain('+refreshed line')
  })

  /*
   * #540: the diff's identity included the review thread, so a draft that became a Session over
   * the same files never settled under the new key, and the next large refresh unmounted the diff.
   */
  it('keeps the diff mounted through a large refresh after a draft becomes a Session', async () => {
    vi.mocked(api.getGitDiff).mockResolvedValue({ ok: true, files: filesOf('file', 9) })
    const view = render(panel({ refreshToken: 0 }))
    await screen.findByRole('button', { name: 'select src/file-8.ts' })
    view.rerender(panel({ refreshToken: 0, sessionId: SessionId('session-1') }))
    await nextTask()
    const codeView = screen.getByTestId('code-view')

    vi.mocked(api.getGitDiff).mockResolvedValue({
      ok: true,
      files: filesOf('file', 9, 'refreshed line'),
    })
    view.rerender(panel({ refreshToken: 1, sessionId: SessionId('session-1') }))
    await waitFor(() => expect(api.getGitDiff).toHaveBeenCalledTimes(2))
    for (let step = 0; step < 10; step += 1) {
      await nextTask()
      expect(screen.getByTestId('code-view')).toBe(codeView)
      expect(screen.queryByLabelText('Loading')).toBeNull()
    }
  })
})
