import type { GitDiffResult } from '@shared/types/git'
import { describe, expect, it, vi } from 'vitest'
import { invalidateGitStatusCache } from '../../git-status-cache'
import { readCoalescedWorkingTreeDiff } from '../git-host-operations'

function deferred() {
  let resolve: (value: GitDiffResult) => void = () => undefined
  const promise = new Promise<GitDiffResult>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

const EMPTY: GitDiffResult = { ok: true, files: [] }

/*
 * Every refresh of the panel asks for the whole working-tree diff, about six Git processes. A
 * refresh that arrives while the same tree is being read joins that read (as branch lists do).
 */
describe('coalesced working-tree diff reads', () => {
  it('joins a second read of the same tree while the first runs', async () => {
    const first = deferred()
    const load = vi.fn(() => first.promise)

    const one = readCoalescedWorkingTreeDiff('/repo-a', load)
    const two = readCoalescedWorkingTreeDiff('/repo-a', load)
    first.resolve(EMPTY)

    expect(await one).toBe(EMPTY)
    expect(await two).toBe(EMPTY)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reads again once the first read ended, for another tree, or after a Host change', async () => {
    const load = vi.fn(() => Promise.resolve(EMPTY))

    await readCoalescedWorkingTreeDiff('/repo-b', load)
    await readCoalescedWorkingTreeDiff('/repo-b', load)
    expect(load).toHaveBeenCalledTimes(2)

    const slow = deferred()
    const pending = readCoalescedWorkingTreeDiff('/repo-c', () => slow.promise)
    const other = readCoalescedWorkingTreeDiff('/repo-d', load)
    invalidateGitStatusCache('/repo-c')
    const after = readCoalescedWorkingTreeDiff('/repo-c', load)
    slow.resolve(EMPTY)
    await Promise.all([pending, other, after])
    expect(load).toHaveBeenCalledTimes(4)
  })
})
