import { RepositoryPath } from '@shared/types/brand'
import type { GitBranchListResult } from '@shared/types/git'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock } = vi.hoisted(() => ({
  apiMock: { listGitBranches: vi.fn() },
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { useGitStore } from '../git-store'
import { GIT_STORE_RESET_STATE, makeBranchList } from './git-store.test-utils'

/*
 * The branch list read for each repository (#547): pointing at a Session in another project reads
 * its list ahead, and opening it shows that list at once instead of "Loading branches…".
 */

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

const cachedList = (repositoryPath: string) =>
  useGitStore.getState().branchListsByRepositoryPath[repositoryPath]

describe('The per-repository branch list cache', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useGitStore.setState(GIT_STORE_RESET_STATE)
  })

  it('shows the list read ahead at once when the repository is opened, while reading it again', async () => {
    const repository = RepositoryPath('/repo-seeded')
    apiMock.listGitBranches.mockResolvedValueOnce(makeBranchList({ currentBranch: 'ahead' }))
    useGitStore.getState().prefetchBranches(repository)
    await vi.waitFor(() => expect(cachedList(repository)).toBeDefined())
    const reread = deferred<GitBranchListResult>()
    apiMock.listGitBranches.mockReturnValueOnce(reread.promise)

    const refresh = useGitStore.getState().refreshBranches(repository)

    expect(useGitStore.getState()).toMatchObject({
      branchesRepositoryPath: repository,
      branches: { currentBranch: 'ahead' },
      isLoadingBranches: true,
    })
    reread.resolve(makeBranchList({ currentBranch: 'reread' }))
    await refresh
    expect(useGitStore.getState().branches?.currentBranch).toBe('reread')
    expect(cachedList(repository)?.currentBranch).toBe('reread')
  })

  it('keeps a list the slot read after a read ahead was sent', async () => {
    const repository = RepositoryPath('/repo-overtaken')
    const ahead = deferred<GitBranchListResult>()
    apiMock.listGitBranches
      .mockReturnValueOnce(ahead.promise)
      .mockResolvedValueOnce(makeBranchList({ currentBranch: 'slot' }))

    useGitStore.getState().prefetchBranches(repository)
    await Promise.resolve()
    await useGitStore.getState().refreshBranches(repository)
    ahead.resolve(makeBranchList({ currentBranch: 'ahead' }))
    await vi.waitFor(() => expect(apiMock.listGitBranches).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve))

    expect(cachedList(repository)?.currentBranch).toBe('slot')
    expect(useGitStore.getState().branches?.currentBranch).toBe('slot')
  })

  it("caches a repository's newest list even when a read of another one was sent after it", async () => {
    const cloned = RepositoryPath('/repo-cloned')
    const other = RepositoryPath('/repo-other')
    const clonedRead = deferred<GitBranchListResult>()
    apiMock.listGitBranches
      .mockReturnValueOnce(clonedRead.promise)
      .mockResolvedValueOnce(makeBranchList({ currentBranch: 'other-branch' }))

    const first = useGitStore.getState().refreshBranches(cloned)
    await useGitStore.getState().refreshBranches(other)
    clonedRead.resolve(makeBranchList({ currentBranch: 'main' }))
    await first

    expect(cachedList(cloned)?.currentBranch).toBe('main')
    expect(useGitStore.getState()).toMatchObject({
      branchesRepositoryPath: other,
      branches: { currentBranch: 'other-branch' },
    })
  })

  it('does not let an older read of a repository replace its newer list in the cache', async () => {
    const repository = RepositoryPath('/repo-twice')
    const other = RepositoryPath('/repo-elsewhere')
    const older = deferred<GitBranchListResult>()
    apiMock.listGitBranches
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(makeBranchList({ currentBranch: 'newer' }))
      .mockResolvedValueOnce(makeBranchList({ currentBranch: 'elsewhere' }))

    const first = useGitStore.getState().refreshBranches(repository)
    await useGitStore.getState().refreshBranches(repository)
    await useGitStore.getState().refreshBranches(other)
    older.resolve(makeBranchList({ currentBranch: 'HEAD-half-cloned' }))
    await first

    expect(cachedList(repository)?.currentBranch).toBe('newer')
  })

  it('caches nothing for a failed read ahead, and the next one reads again', async () => {
    const repository = RepositoryPath('/repo-failed')
    const failed = deferred<GitBranchListResult>()
    apiMock.listGitBranches
      .mockReturnValueOnce(failed.promise)
      .mockResolvedValueOnce(makeBranchList({ currentBranch: 'retried' }))

    useGitStore.getState().prefetchBranches(repository)
    await Promise.resolve()
    failed.reject(new Error('not a repository'))
    await new Promise((resolve) => setTimeout(resolve))
    expect(cachedList(repository)).toBeUndefined()

    useGitStore.getState().prefetchBranches(repository)
    await vi.waitFor(() => expect(cachedList(repository)?.currentBranch).toBe('retried'))
    expect(useGitStore.getState().branchesRepositoryPath).toBeNull()
  })
})
