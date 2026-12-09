import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveRepositoryRoot } from '../repository-root'
import { resolveUntrackedStatus } from '../status-untracked-stats'
import { listUntrackedFiles, untrackedLineCounts } from '../untracked-files'

vi.mock('../untracked-files', () => ({ listUntrackedFiles: vi.fn(), untrackedLineCounts: vi.fn() }))
vi.mock('../repository-root', () => ({ resolveRepositoryRoot: vi.fn() }))

function listing(paths: readonly string[]) {
  vi.mocked(listUntrackedFiles).mockResolvedValue({ paths: [...paths], total: paths.length })
}

const UNTRACKED = { status: 'untracked', staged: false, unstaged: true } as const

describe('untracked status statistics', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(resolveRepositoryRoot).mockResolvedValue('/root')
  })

  it('counts untracked files with the scratch index the Changes panel diffs, at the root', async () => {
    listing(['one.txt', 'asset.bin', 'nested/'])
    vi.mocked(untrackedLineCounts).mockResolvedValue(
      new Map([
        ['one.txt', { additions: 2, deletions: 0 }],
        ['asset.bin', { additions: 0, deletions: 0 }],
      ]),
    )

    const result = await resolveUntrackedStatus('/root/sub', [
      { path: 'one.txt', ...UNTRACKED },
      { path: 'asset.bin', ...UNTRACKED },
      { path: 'nested/', ...UNTRACKED },
    ])

    // A nested repository is not counted: Git does not look into it.
    expect(untrackedLineCounts).toHaveBeenCalledWith('/root', ['one.txt', 'asset.bin'])
    expect(result.numstat.get('one.txt')).toEqual({ additions: 2, deletions: 0 })
  })

  it('counts nothing when Git could not count the lines', async () => {
    listing(['first.txt'])
    vi.mocked(untrackedLineCounts).mockResolvedValue(null)

    const result = await resolveUntrackedStatus('/root', [{ path: 'first.txt', ...UNTRACKED }])

    expect(result.numstat.size).toBe(0)
    expect(result.porcelain.map((entry) => entry.path)).toEqual(['first.txt'])
  })
})
