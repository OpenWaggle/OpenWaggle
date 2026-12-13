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

function frame(laneKey: string, id: string) {
  const value: TestFrame = { laneKey, id }
  return value
}

describe('Local Session machine lanes', () => {
  it('runs one lane in arrival order while another lane runs beside it', async () => {
    const slow = deferred()
    const log: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (next) => {
        log.push(`start ${next.id}`)
        if (next.id === 'a1') await slow.promise
        log.push(`end ${next.id}`)
      },
    })

    lanes.admit(frame('a', 'a1'), 1)
    lanes.admit(frame('a', 'a2'), 1)
    lanes.admit(frame('b', 'b1'), 1)
    await settle()
    // A slow close on terminal a never holds the keystrokes of terminal b.
    expect(log).toEqual(['start a1', 'start b1', 'end b1'])

    slow.resolve()
    await settle()
    expect(log).toEqual(['start a1', 'start b1', 'end b1', 'end a1', 'start a2', 'end a2'])
    expect(lanes.activeLaneCount).toBe(0)
    expect(lanes.usage).toEqual({ frames: 0, bytes: 0 })
  })

  it('turns away a frame over the queue bound of its lane and keeps the others', async () => {
    const slow = deferred()
    const ran: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (next) => {
        ran.push(next.id)
        await slow.promise
      },
      maxQueuedPerLane: 2,
    })

    const verdicts = ['1', '2', '3', '4'].map((id) => lanes.admit(frame('a', id), 1))
    expect(verdicts).toEqual(['admitted', 'admitted', 'admitted', 'lane-full'])

    slow.resolve()
    await settle()
    expect(ran).toEqual(['1', '2', '3'])
  })

  it('turns away a new lane past the lane bound', () => {
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: () => new Promise(() => undefined),
      maxLanes: 2,
    })

    lanes.admit(frame('a', '1'), 1)
    lanes.admit(frame('b', '2'), 1)
    expect(lanes.admit(frame('c', '3'), 1)).toBe('lane-full')
    expect(lanes.activeLaneCount).toBe(2)
  })

  // A client that sends and never reads must hold its own frames, not the Host's memory.
  it('holds a frame against the connection bounds until it settles', async () => {
    const slow = deferred()
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: () => slow.promise,
      maxFrames: 3,
      maxBytes: 100,
    })

    expect(lanes.admit(frame('a', '1'), 60)).toBe('admitted')
    expect(lanes.admit(frame('b', '2'), 50)).toBe('connection-full')
    expect(lanes.admit(frame('b', '3'), 40)).toBe('admitted')
    expect(lanes.admit(frame('c', '4'), 0)).toBe('admitted')
    expect(lanes.admit(frame('d', '5'), 0)).toBe('connection-full')
    expect(lanes.usage).toEqual({ frames: 3, bytes: 100 })

    slow.resolve()
    await settle()
    expect(lanes.usage).toEqual({ frames: 0, bytes: 0 })
    expect(lanes.admit(frame('d', '6'), 500)).toBe('admitted')
  })

  it('keeps a lane going after a frame fails', async () => {
    const ran: string[] = []
    const lanes = new LocalSessionMachineLanes<TestFrame>({
      run: async (next) => {
        ran.push(next.id)
        if (next.id === '1') throw new Error('failed')
      },
    })

    lanes.admit(frame('a', '1'), 1)
    lanes.admit(frame('a', '2'), 1)
    await settle()
    expect(ran).toEqual(['1', '2'])
    expect(lanes.usage).toEqual({ frames: 0, bytes: 0 })
  })

  it('drops queued frames, returns their room and admits nothing once closed', async () => {
    const slow = deferred()
    const run = vi.fn(() => slow.promise)
    const lanes = new LocalSessionMachineLanes<TestFrame>({ run })

    lanes.admit(frame('a', '1'), 10)
    lanes.admit(frame('a', '2'), 10)
    lanes.close()
    expect(lanes.usage).toEqual({ frames: 1, bytes: 10 })
    expect(lanes.admit(frame('b', '3'), 1)).toBe('connection-full')
    slow.resolve()
    await settle()
    expect(run).toHaveBeenCalledOnce()
    expect(lanes.usage).toEqual({ frames: 0, bytes: 0 })
  })
})
