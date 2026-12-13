import { beforeEach, describe, expect, it, vi } from 'vitest'

const { broadcastMock } = vi.hoisted(() => ({ broadcastMock: vi.fn() }))

vi.mock('../../../utils/broadcast', () => ({
  broadcastToWindows: (channel: string, payload: unknown) => broadcastMock(channel, payload),
}))

const {
  broadcastGitWorkingTreeChanged,
  broadcastGitWorkingTreeChangedOnSuccess,
  rememberGitStatusPath,
} = await import('../working-tree-change-broadcast')

function broadcastPaths() {
  return broadcastMock.mock.calls.map(([, payload]) => payload)
}

/*
 * The Session Host owns the Git caches and has no windows (ADR 0079), so this window tells its
 * windows after a Git mutation it relayed, under every path of that tree a window reads.
 */
describe('Git working tree change broadcasts', () => {
  beforeEach(() => {
    broadcastMock.mockClear()
  })

  it('reaches a window that reads the same tree under its root or a subfolder', () => {
    rememberGitStatusPath('/repo')
    rememberGitStatusPath('/repo/packages/app')
    rememberGitStatusPath('/home/dev/.openwaggle/worktrees/repo/session-1')

    broadcastGitWorkingTreeChanged('/repo/packages/app')

    expect(broadcastPaths()).toEqual([
      { workingPath: '/repo/packages/app' },
      { workingPath: '/repo' },
    ])
  })

  it.each([
    [{ ok: true }, 1],
    [{ ok: false, code: 'unknown', message: 'Git failed.' }, 0],
  ])('after a mutation that answered %o, sends %i change', (result, expected) => {
    broadcastGitWorkingTreeChangedOnSuccess(result, '/elsewhere')

    expect(broadcastMock).toHaveBeenCalledTimes(expected)
  })
})
