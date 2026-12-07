import { describe, expect, it, vi } from 'vitest'
import {
  LocalSessionMachineOutbox,
  LocalSessionMachineOutboxOverflowError,
  MAX_MACHINE_FRAMES_IN_WRITER,
} from '../local-session-machine-outbox'

/** A writer the test drains frame by frame, recording the order frames reached it. */
function controlledSend() {
  const reached: unknown[] = []
  const finish: (() => void)[] = []
  const send = vi.fn(
    (value: unknown) =>
      new Promise<void>((resolve) => {
        reached.push(value)
        finish.push(resolve)
      }),
  )
  return { reached, finish, send }
}

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

describe('Local Session machine outbox', () => {
  // Stream seqs reached the writer as 0..6,9,7 when a new write took a freed slot first.
  it.each([0, 1, 2, 3, 4, 5])(
    'hands frames to the writer in order when a write starts %i turns after a slot frees',
    async (turns) => {
      const { reached, finish, send } = controlledSend()
      const outbox = new LocalSessionMachineOutbox({ send, maxWaiting: 100, overflow: vi.fn() })
      const given = MAX_MACHINE_FRAMES_IN_WRITER + 2
      const writes = Array.from({ length: given }, (_, index) => outbox.write(index))
      await settle()
      expect(reached).toHaveLength(MAX_MACHINE_FRAMES_IN_WRITER)

      finish.shift()?.()
      for (let turn = 0; turn < turns; turn += 1) await Promise.resolve()
      const late = outbox.write('late')
      for (let index = 0; index < given; index += 1) {
        await settle()
        finish.shift()?.()
      }
      await Promise.all([...writes, late])

      expect(reached).toEqual([...Array.from({ length: given }, (_, index) => index), 'late'])
    },
  )

  it('closes the connection instead of growing past its bound', async () => {
    const { send } = controlledSend()
    const overflow = vi.fn()
    const outbox = new LocalSessionMachineOutbox({ send, maxWaiting: 2, overflow })

    for (let index = 0; index < MAX_MACHINE_FRAMES_IN_WRITER + 2; index += 1) {
      void outbox.write(index)
    }
    await expect(outbox.write('one too many')).rejects.toBeInstanceOf(
      LocalSessionMachineOutboxOverflowError,
    )
    expect(overflow).toHaveBeenCalledOnce()
    expect(outbox.waitingCount).toBe(2)
  })
})
