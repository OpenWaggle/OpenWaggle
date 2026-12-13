import { describe, expect, it, vi } from 'vitest'
import {
  LocalSessionMachineOutbox,
  type LocalSessionMachineOutboxInput,
  LocalSessionMachineOutboxOverflowError,
  MAX_MACHINE_FRAMES_IN_WRITER,
} from '../local-session-machine-outbox'
import { SerializedLocalSessionFrame } from '../local-session-serialized-frame'

function frame(name: string | number, bytes = 0) {
  return new SerializedLocalSessionFrame('test', String(name).padEnd(bytes, ' '))
}

/** A writer the test drains frame by frame, recording the order frames reached it. */
function controlledSend() {
  const reached: string[] = []
  const finish: (() => void)[] = []
  const send = vi.fn(
    (value: unknown) =>
      new Promise<void>((resolve) => {
        reached.push(value instanceof SerializedLocalSessionFrame ? value.json.trim() : '?')
        finish.push(resolve)
      }),
  )
  return { reached, finish, send }
}

function outboxWith(input: Partial<LocalSessionMachineOutboxInput> = {}) {
  const { reached, finish, send } = controlledSend()
  const overflow = vi.fn()
  const outbox = new LocalSessionMachineOutbox({ send, maxWaiting: 100, overflow, ...input })
  return { outbox, reached, finish, overflow }
}

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

describe('Local Session machine outbox', () => {
  // Stream seqs reached the writer as 0..6,9,7 when a new write took a freed slot first.
  it.each([0, 1, 2, 3, 4, 5])(
    'hands frames to the writer in order when a write starts %i turns after a slot frees',
    async (turns) => {
      const { outbox, reached, finish } = outboxWith()
      const given = MAX_MACHINE_FRAMES_IN_WRITER + 2
      const writes = Array.from({ length: given }, (_, index) => outbox.write(frame(index)))
      await settle()
      expect(reached).toHaveLength(MAX_MACHINE_FRAMES_IN_WRITER)

      finish.shift()?.()
      for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
      const late = outbox.write(frame('late'))
      for (let index = 0; index < given; index += 1) {
        await settle()
        finish.shift()?.()
      }
      await Promise.all([...writes, late])

      expect(reached).toEqual([...Array.from({ length: given }, (_, index) => `${index}`), 'late'])
    },
  )

  // Two sends ended in one turn; A waited, and B, written before A resumed, reached the writer first.
  it('starts a waiting frame in the turn its slot frees', async () => {
    const { outbox, reached, finish } = outboxWith()
    for (let index = 0; index < MAX_MACHINE_FRAMES_IN_WRITER; index += 1) {
      void outbox.write(frame(`w${index}`))
    }
    finish[0]?.()
    finish[1]?.()
    void outbox.write(frame('A'))
    void Promise.resolve().then(() => outbox.write(frame('B')))
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(reached.slice(MAX_MACHINE_FRAMES_IN_WRITER)).toEqual(['A', 'B'])
  })

  it('closes the connection instead of growing past its bound', async () => {
    const { outbox, overflow } = outboxWith({ maxWaiting: 2 })

    for (let index = 0; index < MAX_MACHINE_FRAMES_IN_WRITER + 2; index += 1) {
      void outbox.write(frame(index))
    }
    await expect(outbox.write(frame('one too many'))).rejects.toBeInstanceOf(
      LocalSessionMachineOutboxOverflowError,
    )
    expect(overflow).toHaveBeenCalledOnce()
    expect(outbox.waitingCount).toBe(2)
    await expect(outbox.write(frame('after'))).rejects.toBeInstanceOf(
      LocalSessionMachineOutboxOverflowError,
    )
    expect(overflow).toHaveBeenCalledOnce()
  })

  // One answer per lane, of any size, sat outside every bound: 256 of 4 MiB held 1 GB.
  it('closes the connection once its unwritten bytes pass the bound', async () => {
    const { outbox, overflow } = outboxWith({ maxBytes: 1000, stalledBytes: 1000 })

    // One frame larger than the bound goes alone.
    void outbox.write(frame('large', 2000))
    await expect(outbox.write(frame('next', 10))).rejects.toBeInstanceOf(
      LocalSessionMachineOutboxOverflowError,
    )
    expect(overflow).toHaveBeenCalledOnce()
  })

  it('closes a stalled connection over its stall bound, and keeps one that writes', async () => {
    vi.useFakeTimers()
    try {
      const moving = outboxWith({ stalledBytes: 100, stallMs: 1000, now: () => Date.now() })
      const stalled = outboxWith({ stalledBytes: 100, stallMs: 1000, now: () => Date.now() })
      for (let index = 0; index < 12; index += 1) {
        void moving.outbox.write(frame(index, 50))
        void stalled.outbox.write(frame(index, 50))
      }
      for (let step = 0; step < 5; step += 1) {
        await vi.advanceTimersByTimeAsync(500)
        moving.finish.shift()?.()
      }

      expect(stalled.overflow).toHaveBeenCalledOnce()
      expect(moving.overflow).not.toHaveBeenCalled()
      expect(stalled.outbox.pendingBytes).toBe(600)
    } finally {
      vi.useRealTimers()
    }
  })
})
