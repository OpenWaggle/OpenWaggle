import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { HostMachineConnection } from '../../application/host-machine-connection'
import {
  isDesktopMachineCaller,
  LocalSessionConnectionMachine,
} from '../local-session-connection-machine'
import { SerializedLocalSessionFrame } from '../local-session-serialized-frame'
import type { LocalSessionServerDependencies } from '../local-session-server'

const DRAINING = new Error('The Session Host is stopping.')

function machine(
  options: {
    readonly draining?: boolean
    readonly dispatch?: LocalSessionServerDependencies['dispatchMachine']
  } = {},
) {
  const sent: unknown[] = []
  const untrack = vi.fn()
  const track = vi.fn(() => untrack)
  const acquire = vi.fn((_kind: string, acquireOptions?: { whileDraining?: boolean }) => {
    if (options.draining && !acquireOptions?.whileDraining) throw DRAINING
    return () => undefined
  })
  let connection: HostMachineConnection | null = null
  const dispatchMachine: LocalSessionServerDependencies['dispatchMachine'] =
    options.dispatch ??
    (async (input) => {
      connection = input.connection
      return { contract: 'machine-v1', channel: input.channel, result: { kind: 'undefined' } }
    })
  const subject = new LocalSessionConnectionMachine({
    dependencies: fromPartial<LocalSessionServerDependencies>({
      liveness: { acquire },
      inflightCommands: { track },
      dispatchMachine,
    }),
    caller: () => ({ callerId: 'gui:local-user' }),
    negotiatedRevision: () => 34,
    // Machine frames reach the writer serialized; the test reads them back.
    send: async (value) => {
      sent.push(value instanceof SerializedLocalSessionFrame ? JSON.parse(value.json) : value)
    },
    destroy: vi.fn(),
    channels: {
      isInteractive: (channel) => channel === 'test:keystroke',
      admittedWhileDraining: (channel) => channel === 'test:keystroke' || channel === 'test:read',
    },
  })
  return { subject, sent, track, untrack, acquire, connection: () => connection }
}

function frame(channel: string, laneKey = channel, requestId = `request-${channel}`) {
  return { kind: 'machine' as const, requestId, channel, laneKey, args: [] }
}

describe('Local Session connection machine', () => {
  it('takes machine frames from the desktop app alone', () => {
    expect(isDesktopMachineCaller({ callerId: 'gui:local-user' })).toBe(true)
    expect(isDesktopMachineCaller({ callerId: 'local-user:cli' })).toBe(false)
    expect(
      isDesktopMachineCaller(
        fromPartial({ callerId: 'gui:local-user', profileAuthority: { profileId: 'p' } }),
      ),
    ).toBe(false)
    expect(isDesktopMachineCaller(null)).toBe(false)
  })

  // Typing in a terminal must not hold background indexing off for ever.
  it('tracks foreground work for every machine frame but interactive ones', async () => {
    const { subject, sent, track, untrack } = machine()

    await subject.admit(frame('test:keystroke'))
    await subject.admit(frame('test:open'))
    await vi.waitFor(() => expect(untrack).toHaveBeenCalledOnce())

    expect(sent).toHaveLength(2)
    expect(track).toHaveBeenCalledOnce()
    expect(track).toHaveBeenCalledWith({
      contract: 'machine-v1',
      request: { channel: 'test:open' },
    })
  })

  it('answers interactive and read-only frames while the Host drains, and refuses the rest', async () => {
    const { subject, sent } = machine({ draining: true })

    await subject.admit(frame('test:keystroke'))
    await subject.admit(frame('test:read'))
    await subject.admit(frame('test:open'))
    await vi.waitFor(() => expect(sent).toHaveLength(3))

    expect(sent).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'response', requestId: 'request-test:keystroke' }),
        expect.objectContaining({ kind: 'response', requestId: 'request-test:read' }),
        expect.objectContaining({
          kind: 'error',
          requestId: 'request-test:open',
          code: 'host_draining',
          errorKind: 'host_unavailable',
          retryable: true,
        }),
      ]),
    )
  })

  it('answers a lane flood before the read loop goes on', async () => {
    const { subject, sent } = machine({ dispatch: () => new Promise(() => undefined) })

    for (let index = 0; index <= 64; index += 1) {
      await subject.admit(frame('test:open', 'one-lane', `request-${index}`))
    }
    // The 66th frame is past the running one and 64 queued; its refusal is written already.
    await subject.admit(frame('test:open', 'one-lane', 'request-flood'))
    expect(sent).toEqual([
      expect.objectContaining({
        kind: 'error',
        requestId: 'request-flood',
        code: 'machine_lane_backpressure',
      }),
    ])
  })

  it('runs every close listener even when one throws', async () => {
    const { subject, sent, connection } = machine()
    await subject.admit(frame('test:open'))
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const held = connection()
    const later = vi.fn()
    held?.onClose(() => {
      throw new Error('listener failed')
    })
    held?.onClose(later)

    subject.close()
    expect(later).toHaveBeenCalledOnce()
  })
})
