import type { MachineStreamData } from '@shared/types/local-session-protocol'
import { describe, expect, it, vi } from 'vitest'
import { LocalSessionMachineStreams } from '../local-session-machine-streams'
import type { SerializedLocalSessionFrame } from '../local-session-serialized-frame'

function data(text: string) {
  const value: MachineStreamData = {
    kind: 'workspace-files-changed',
    event: { workingPath: '/project', paths: [text], overflow: false },
  }
  return value
}

function recorder() {
  const written: { readonly frame: SerializedLocalSessionFrame; readonly maxBytes: number }[] = []
  const write = vi.fn(async (frame: SerializedLocalSessionFrame, options: { maxBytes: number }) => {
    written.push({ frame, maxBytes: options.maxBytes })
  })
  return { written, write }
}

function frameBytes(text: string) {
  const probe = new LocalSessionMachineStreams(async () => undefined)
  return probe
    .open()
    .send(data(text))
    .then(() => probe.outstandingBytes)
}

describe('Local Session machine streams', () => {
  it('holds frames past the credit until the client acknowledges what it read', async () => {
    const bytes = await frameBytes('x'.repeat(100))
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, bytes * 2)
    const stream = streams.open()

    await expect(stream.send(data('x'.repeat(100)))).resolves.toBe(true)
    await expect(stream.send(data('x'.repeat(100)))).resolves.toBe(true)
    const third = stream.send(data('x'.repeat(100)))
    let thirdQueued = false
    void third.then(() => {
      thirdQueued = true
    })
    await Promise.resolve()
    expect(written).toHaveLength(2)
    expect(thirdQueued).toBe(false)

    streams.acknowledge(stream.streamId, { kind: 'received', through: 0 })
    await expect(third).resolves.toBe(true)
    expect(written).toHaveLength(3)
    expect(written.every((entry) => entry.maxBytes === 1024 * 1024)).toBe(true)
    expect(streams.outstandingBytes).toBe(bytes * 2)
  })

  it('keeps one order across the streams of a connection', async () => {
    const bytes = await frameBytes('x')
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, bytes)
    const first = streams.open()
    const second = streams.open()

    void first.send(data('x'))
    const blockedFirst = first.send(data('x'))
    const blockedSecond = second.send(data('x'))
    streams.acknowledge(first.streamId, { kind: 'received', through: 0 })
    await blockedFirst
    expect(written.map((entry) => entry.frame.json)).toEqual([
      expect.stringContaining(first.streamId),
      expect.stringContaining(first.streamId),
    ])
    streams.acknowledge(first.streamId, { kind: 'received', through: 1 })
    await expect(blockedSecond).resolves.toBe(true)
  })

  it('writes a frame larger than the credit alone', async () => {
    const { written, write } = recorder()
    const streams = new LocalSessionMachineStreams(write, 10)
    const stream = streams.open()

    await expect(stream.send(data('x'.repeat(100)))).resolves.toBe(true)
    expect(written).toHaveLength(1)
  })

  it('returns the credit of a closed stream and drops its waiting frames', async () => {
    const bytes = await frameBytes('x')
    const { written, write } = recorder()
    const onClose = vi.fn()
    const streams = new LocalSessionMachineStreams(write, bytes)
    const closing = streams.open({ onClose })
    const other = streams.open()

    void closing.send(data('x'))
    const dropped = closing.send(data('x'))
    const waiting = other.send(data('x'))
    closing.close()

    await expect(dropped).resolves.toBe(false)
    await expect(waiting).resolves.toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
    expect(written).toHaveLength(2)
    await expect(closing.send(data('x'))).resolves.toBe(false)
  })

  it('closes every stream with its connection', async () => {
    const onClose = vi.fn()
    const streams = new LocalSessionMachineStreams(async () => undefined)
    const stream = streams.open({ onClose })

    streams.close()
    expect(onClose).toHaveBeenCalledOnce()
    expect(streams.outstandingBytes).toBe(0)
    await expect(stream.send(data('x'))).resolves.toBe(false)
    const late = vi.fn()
    streams.open({ onClose: late })
    expect(late).toHaveBeenCalledOnce()
  })

  it('hands an owner acknowledgement to the stream that owns it', () => {
    const onAcknowledge = vi.fn()
    const streams = new LocalSessionMachineStreams(async () => undefined)
    const stream = streams.open({ onAcknowledge })
    const ack = {
      kind: 'terminal-output',
      ownerKey: 'owner',
      terminalId: 'terminal-1',
      outputGeneration: 1,
      endOffset: 42,
    } as const

    streams.acknowledge(stream.streamId, ack)
    streams.acknowledge('unknown-stream', ack)
    expect(onAcknowledge).toHaveBeenCalledOnce()
    expect(onAcknowledge).toHaveBeenCalledWith(ack)
  })
})
