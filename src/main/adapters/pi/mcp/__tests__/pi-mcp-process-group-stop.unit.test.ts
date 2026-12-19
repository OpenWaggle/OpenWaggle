import { afterEach, describe, expect, it, vi } from 'vitest'
import { killPendingMcpProcessGroups, stopMcpProcessGroup } from '../pi-mcp-upstream'

afterEach(() => {
  vi.restoreAllMocks()
})

describe.skipIf(process.platform === 'win32')("stopping a stdio server's process group", () => {
  it('kills a group that ignored SIGTERM at Host exit, without waiting for the grace', async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)

    await stopMcpProcessGroup(4242)
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM')

    killPendingMcpProcessGroups()
    expect(kill).toHaveBeenCalledWith(-4242, 'SIGKILL')
    kill.mockClear()
    // Each group is killed once.
    killPendingMcpProcessGroups()
    expect(kill).not.toHaveBeenCalled()
  })

  it("ends the group's record once it is sent SIGKILL, or at once when it has gone", async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    const ended: number[] = []

    await stopMcpProcessGroup(4242, async () => {
      ended.push(4242)
    })
    expect(ended).toEqual([])
    killPendingMcpProcessGroups()
    expect(ended).toEqual([4242])

    kill.mockImplementation(() => {
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    })
    await stopMcpProcessGroup(5151, async () => {
      ended.push(5151)
    })
    expect(ended).toEqual([4242, 5151])
  })
})
