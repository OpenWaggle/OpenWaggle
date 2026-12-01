import { WorkingPath } from '@shared/types/brand'
import type { GitDiffResult, GitFileDiff } from '@shared/types/git'
import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetLoadedDiffs } from '../diff-panel-diffs-state'
import { useDiffPanelDiffs } from '../useDiffPanelDiffs'

const getGitDiffMock = vi.hoisted(() => vi.fn<(path: string) => Promise<GitDiffResult>>())

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitDiff: getGitDiffMock,
    getGitBranchDiff: vi.fn(() => new Promise(() => {})),
  }),
}))

const README_DIFF: GitFileDiff = {
  path: 'README.md',
  additions: 1,
  deletions: 0,
  diff: '@@ -1 +1,2 @@\n hello\n+world',
}

interface ObservedDiff {
  readonly isLoading: boolean
  readonly files: readonly string[]
}

function observeDiffs(path: string, observed: ObservedDiff[]) {
  function Probe() {
    const diffs = useDiffPanelDiffs(WorkingPath(path), { kind: 'unstaged' })
    observed.push({ isLoading: diffs.isLoading, files: diffs.fileDiffs.map((file) => file.path) })
    return null
  }
  return render(<Probe />)
}

describe('useDiffPanelDiffs remembered diffs', () => {
  beforeEach(() => {
    forgetLoadedDiffs()
    getGitDiffMock.mockReset()
  })

  it('paints the last diff of a working path at once when the panel mounts again', async () => {
    getGitDiffMock.mockResolvedValue({ ok: true, files: [README_DIFF] })
    const first: ObservedDiff[] = []
    const view = observeDiffs('/repo', first)
    await waitFor(() => expect(first.at(-1)?.files).toEqual(['README.md']))
    expect(first[0]).toEqual({ isLoading: true, files: [] })
    view.unmount()

    getGitDiffMock.mockImplementation(() => new Promise(() => {}))
    const revisit: ObservedDiff[] = []
    observeDiffs('/repo', revisit)

    // The refresh runs behind the remembered diff; no render shows the spinner or an empty panel.
    expect(getGitDiffMock).toHaveBeenCalledTimes(2)
    expect(revisit).not.toContainEqual(expect.objectContaining({ isLoading: true }))
    expect(revisit.every((frame) => frame.files.includes('README.md'))).toBe(true)
  })

  it('shows its own loading state, not another path diff, on the switch to a new working path', async () => {
    getGitDiffMock.mockResolvedValueOnce({ ok: true, files: [README_DIFF] })
    const observed: ObservedDiff[] = []
    function Probe({ path }: { readonly path: string }) {
      const diffs = useDiffPanelDiffs(WorkingPath(path), { kind: 'unstaged' })
      observed.push({ isLoading: diffs.isLoading, files: diffs.fileDiffs.map((file) => file.path) })
      return null
    }
    const view = render(<Probe path="/repo-a" />)
    await waitFor(() => expect(observed.at(-1)?.files).toEqual(['README.md']))

    getGitDiffMock.mockImplementation(() => new Promise(() => {}))
    const switchedAt = observed.length
    view.rerender(<Probe path="/repo-b" />)

    expect(observed.slice(switchedAt)).not.toContainEqual(
      expect.objectContaining({ files: ['README.md'] }),
    )
    expect(observed.at(-1)).toEqual({ isLoading: true, files: [] })
  })
})
