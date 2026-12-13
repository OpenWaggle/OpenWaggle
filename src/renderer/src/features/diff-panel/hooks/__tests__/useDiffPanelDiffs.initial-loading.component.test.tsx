import { WorkingPath } from '@shared/types/brand'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiffScopeSelection } from '../../state/diff-scope-store'
import { useDiffPanelDiffs } from '../useDiffPanelDiffs'

const getGitDiffMock = vi.hoisted(() => vi.fn(() => new Promise(() => {})))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitDiff: getGitDiffMock,
    getGitBranchDiff: vi.fn(() => new Promise(() => {})),
  }),
}))

describe('useDiffPanelDiffs initial feedback', () => {
  beforeEach(() => {
    getGitDiffMock.mockReset()
    getGitDiffMock.mockImplementation(() => new Promise(() => {}))
  })

  it('reports a known working-tree request as loading on the first render', () => {
    const observedLoadingStates: boolean[] = []

    function Probe() {
      observedLoadingStates.push(
        useDiffPanelDiffs(WorkingPath('/repo'), { kind: 'unstaged' }).isLoading,
      )
      return null
    }

    render(<Probe />)

    expect(observedLoadingStates[0]).toBe(true)
    expect(getGitDiffMock).toHaveBeenCalledWith('/repo')
  })

  it('clears a previous failure as soon as a retry starts', async () => {
    getGitDiffMock.mockResolvedValueOnce({
      ok: false,
      code: 'unknown',
      message: 'Git failed.',
    })
    const { result } = renderHook(() =>
      useDiffPanelDiffs(WorkingPath('/repo'), { kind: 'unstaged' }),
    )

    await waitFor(() => expect(result.current.error).toBe('Git failed.'))

    act(() => {
      void result.current.refreshDiff(WorkingPath('/repo'))
    })

    expect(result.current.isLoading).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('drops the previous scope’s files as soon as another scope starts loading', async () => {
    const file = { path: 'src/app.ts', additions: 1, deletions: 0, diff: '+x\n' }
    getGitDiffMock.mockResolvedValueOnce({ ok: true, files: [file] })
    const { result, rerender } = renderHook(
      (props: { selection: DiffScopeSelection }) =>
        useDiffPanelDiffs(WorkingPath('/repo'), props.selection),
      { initialProps: { selection: { kind: 'unstaged' } } },
    )
    await waitFor(() => expect(result.current.fileDiffs).toHaveLength(1))

    rerender({ selection: { kind: 'branch', baseRef: null } })

    expect(result.current.isLoading).toBe(true)
    expect(result.current.fileDiffs).toEqual([])
  })
})
