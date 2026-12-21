import { afterEach, describe, expect, it, vi } from 'vitest'
import { killPendingMcpProcessGroups, stopMcpProcessGroup } from '../pi-mcp-upstream'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const groupGone = () => {
  throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
}

describe.skipIf(process.platform === 'win32')("stopping a stdio server's process group", () => {
  it('kills a group that ignored SIGTERM at Host exit, without waiting for the grace', async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

    const stopping = stopMcpProcessGroup(4242)
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM')

    killPendingMcpProcessGroups()
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL')
    await stopping
    kill.mockClear()
    // Each group is killed once.
    killPendingMcpProcessGroups()
    expect(kill).not.toHaveBeenCalled()
  })

  it("ends the group's record once it is sent SIGKILL, or at once when it has gone", async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    const ended: number[] = []

    const stopping = stopMcpProcessGroup(4242, async () => {
      ended.push(4242)
    })
    expect(ended).toEqual([])
    killPendingMcpProcessGroups()
    expect(ended).toEqual([4242])
    await stopping

    kill.mockImplementation(groupGone)
    await stopMcpProcessGroup(5151, async () => {
      ended.push(5151)
    })
    expect(ended).toEqual([4242, 5151])
  })

  /*
   * CI on Linux: the server's children had exited but were not reaped yet, so the group still
   * answered SIGTERM, and the record outlived the close by the whole grace.
   */
  it('ends the record and resolves as soon as a group sent SIGTERM is gone', async () => {
    let answers = 2
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      if (answers === 0) groupGone()
      answers -= 1
      return true
    })
    const ended: number[] = []

    await stopMcpProcessGroup(6262, async () => {
      ended.push(6262)
    })

    expect(ended).toEqual([6262])
    expect(kill).not.toHaveBeenCalledWith(-6262, 'SIGKILL')
  })

  it('sends SIGKILL to a group still there when the grace ends, then ends its record', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] })
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    const ended: number[] = []

    const stopping = stopMcpProcessGroup(7373, async () => {
      ended.push(7373)
    })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(kill).not.toHaveBeenCalledWith(-7373, 'SIGKILL')
    await vi.advanceTimersByTimeAsync(20)
    await stopping

    expect(kill).toHaveBeenCalledWith(-7373, 'SIGKILL')
    expect(ended).toEqual([7373])
  })
})
