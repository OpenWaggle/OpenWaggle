import { WorkingPath } from '@shared/types/brand'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGitStore } from '@/features/git'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { useDiffPanelGitActions } from '../useDiffPanelGitActions'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitStatus: vi.fn(),
    stageAllGitChanges: vi.fn(),
  }),
}))

/** What the Session Host answers when another OpenWaggle process keeps the repository's lock. */
const SENTENCE =
  'Another OpenWaggle process (number 4242) is changing the Git repository at /repo/.git and did not finish within 5 minutes. Try again when it has finished. If no other OpenWaggle is running, delete /repo/.git/openwaggle-mutation.lock and try again.'

describe('the Git actions of the diff panel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useGitStore.setState({ statusByWorkingPath: {} })
    useUIStore.setState({ toastMessage: null, toastData: null })
  })

  it('shows the sentence of a Stage all another OpenWaggle process kept waiting, whole', async () => {
    vi.mocked(api.stageAllGitChanges).mockResolvedValue({
      ok: false,
      code: 'unknown',
      message: SENTENCE,
    })
    const refreshDiff = vi.fn().mockResolvedValue(undefined)
    const { result } = renderHook(() =>
      useDiffPanelGitActions({
        workingPath: WorkingPath('/repo'),
        fallbackHasChanges: true,
        canMutateWorkingTree: true,
        refreshDiff,
      }),
    )

    act(() => result.current.handleStageAll())

    await waitFor(() =>
      expect(useUIStore.getState().toastData).toMatchObject({
        message: SENTENCE,
        variant: 'error',
      }),
    )
    expect(api.stageAllGitChanges).toHaveBeenCalledWith('/repo')
    // The tree is read again all the same: the answer does not say nothing changed.
    expect(refreshDiff).toHaveBeenCalledWith('/repo')
  })
})
