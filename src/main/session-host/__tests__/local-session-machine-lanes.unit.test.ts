import { describe, expect, it, vi } from 'vitest'
import { LocalSessionMachineLanes } from '../local-session-machine-lanes'

interface TestFrame {
  readonly laneKey: string
  readonly id: string
}

function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((settle) => {
    resolve = settle
  })
  return { promise, resolve: () => resolve() }
}

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

describe('Local Session machine lanes', () => {
  it('runs one lane in arrival order while another lane runs beside it', async () => {
    const slow = deferred()
    const log: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (frame) => {
        log.push(`start ${frame.id}`)
        if (frame.id === 'a1') await slow.promise
        log.push(`end ${frame.id}`)
      },
      refuse: vi.fn(),
    })

    lanes.admit({ laneKey: 'a', id: 'a1' })
    lanes.admit({ laneKey: 'a', id: 'a2' })
    lanes.admit({ laneKey: 'b', id: 'b1' })
    await settle()
    // A slow close on terminal a never holds the keystrokes of terminal b.
    expect(log).toEqual(['start a1', 'start b1', 'end b1'])

    slow.resolve()
    await settle()
    expect(log).toEqual(['start a1', 'start b1', 'end b1', 'end a1', 'start a2', 'end a2'])
    expect(lanes.activeLaneCount).toBe(0)
  })

  it('refuses a frame over the queue bound of its lane and keeps the others', async () => {
    const slow = deferred()
    const refuse = vi.fn()
    const ran: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (frame) => {
        ran.push(frame.id)
        await slow.promise
      },
      refuse,
      maxQueuedPerLane: 2,
    })

    for (const id of ['1', '2', '3', '4']) lanes.admit({ laneKey: 'a', id })
    expect(refuse).toHaveBeenCalledOnce()
    expect(refuse).toHaveBeenCalledWith({ laneKey: 'a', id: '4' })

    slow.resolve()
    await settle()
    expect(ran).toEqual(['1', '2', '3'])
  })

  it('refuses a new lane past the lane bound', () => {
    const refuse = vi.fn()
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: () => new Promise(() => undefined),
      refuse,
      maxLanes: 2,
    })

    lanes.admit({ laneKey: 'a', id: '1' })
    lanes.admit({ laneKey: 'b', id: '2' })
    lanes.admit({ laneKey: 'c', id: '3' })
    expect(refuse).toHaveBeenCalledWith({ laneKey: 'c', id: '3' })
    expect(lanes.activeLaneCount).toBe(2)
  })

  it('keeps a lane going after a frame fails', async () => {
    const ran: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (frame) => {
        ran.push(frame.id)
        if (frame.id === '1') throw new Error('failed')
      },
      refuse: vi.fn(),
    })

    lanes.admit({ laneKey: 'a', id: '1' })
    lanes.admit({ laneKey: 'a', id: '2' })
    await settle()
    expect(ran).toEqual(['1', '2'])
  })

  it('drops queued frames and admits nothing once closed', async () => {
    const slow = deferred()
    const ran: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (frame) => {
        ran.push(frame.id)
        await slow.promise
      },
      refuse: vi.fn(),
    })

    lanes.admit({ laneKey: 'a', id: '1' })
    lanes.admit({ laneKey: 'a', id: '2' })
    lanes.close()
    lanes.admit({ laneKey: 'b', id: '3' })
    slow.resolve()
    await settle()
    expect(ran).toEqual(['1'])
  })
})
