import type { Socket } from 'node:net'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import {
  GuiMachineConnection,
  type GuiMachineConnectionDependencies,
} from '../gui-machine-connection'
import { GuiMachineRequestInvalidError } from '../gui-machine-request'
import type { LocalSessionFrameReader } from '../local-session-client-connection'

const paths = {
  stateRoot: '/state',
  legacyDatabasePath: '/state/legacy.sqlite',
  databasePath: '/state/host.sqlite',
  recoveryDatabasePath: '/state/recovery.sqlite',
  credentialPath: '/state/credential',
  endpoint: '/state/host.sock',
  endpointDirectory: '/state',
  endpointCapabilityPath: null,
}

/** A Host that accepts the connection and drops it at once, as a crashing Host does. */
function droppingHost(beforeDrop: () => void = () => undefined) {
  const open: GuiMachineConnectionDependencies['open'] = async () => ({
    socket: fromPartial<Socket>({ destroy: vi.fn() }),
    reader: fromPartial<LocalSessionFrameReader>({
      next: () => {
        beforeDrop()
        return Promise.reject(new Error('Local Session Host connection closed.'))
      },
    }),
    negotiation: fromPartial({ accepted: true }),
    timeoutMs: 1_000,
  })
  return open
}

describe('GUI machine connection', () => {
  // A connection that dropped right after its handshake retried every 250 ms for ever.
  it('keeps backing off while each connection drops before it proves healthy', async () => {
    const delays: number[] = []
    const onConnected = vi.fn()
    let machine: GuiMachineConnection | null = null
    machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      { onStream: vi.fn(), onConnected },
      {
        open: droppingHost(),
        refreshPaths: async (current) => current,
        now: () => 0,
        connectTimeoutMs: 10,
        wait: async (milliseconds) => {
          delays.push(milliseconds)
          if (delays.length === 5) machine?.close()
        },
      },
    )

    await expect(machine.request('test:echo', 'lane', [])).rejects.toThrow()
    await vi.waitFor(() => expect(delays).toHaveLength(5))

    expect(delays).toEqual([...delays].sort((left, right) => left - right))
    expect(delays[4]).toBeGreaterThan(delays[0] ?? 0)
    expect(onConnected).toHaveBeenCalledTimes(5)
  })

  it('starts over once a connection stayed up long enough', async () => {
    const delays: number[] = []
    let clock = 0
    let machine: GuiMachineConnection | null = null
    machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      { onStream: vi.fn(), onConnected: () => undefined },
      {
        // Each connection stays up 10 s before the Host drops it.
        open: droppingHost(() => {
          clock += 10_000
        }),
        refreshPaths: async (current) => current,
        now: () => clock,
        connectTimeoutMs: 10,
        wait: async (milliseconds) => {
          delays.push(milliseconds)
          if (delays.length === 3) machine?.close()
        },
      },
    )

    await expect(machine.request('test:echo', 'lane', [])).rejects.toThrow()
    await vi.waitFor(() => expect(delays).toHaveLength(3))
    expect(new Set(delays).size).toBe(1)
  })

  // A sleep of 30 s after ten failures must not make a waiting request fail.
  it('ends the backoff sleep when a request waits for the connection', async () => {
    let sleeping: AbortSignal | null = null
    const open = vi.fn(async () => {
      throw Object.assign(new Error('no Host'), { code: 'ENOENT' })
    })
    const machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      { onStream: vi.fn(), onConnected: vi.fn() },
      {
        open,
        refreshPaths: async (current) => current,
        connectTimeoutMs: 20,
        wait: (_milliseconds, signal) =>
          new Promise<void>((resolve) => {
            sleeping = signal
            signal.addEventListener('abort', () => resolve(), { once: true })
          }),
      },
    )

    await expect(machine.request('test:echo', 'lane', [])).rejects.toThrow()
    await vi.waitFor(() => expect(sleeping).not.toBeNull())
    const attempts = open.mock.calls.length
    await expect(machine.request('test:echo', 'lane', [])).rejects.toThrow()
    expect(open.mock.calls.length).toBeGreaterThan(attempts)
    machine.close()
  })

  it('fails a request the Host would refuse as malformed, before it is sent', async () => {
    const open = vi.fn()
    const machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      { onStream: vi.fn(), onConnected: vi.fn() },
      { open, refreshPaths: async (current) => current, wait: async () => undefined },
    )

    await expect(machine.request('test:echo', 'x'.repeat(1025), [])).rejects.toBeInstanceOf(
      GuiMachineRequestInvalidError,
    )
    await expect(
      machine.request(
        'test:echo',
        'lane',
        Array.from({ length: 17 }, () => 1),
      ),
    ).rejects.toBeInstanceOf(GuiMachineRequestInvalidError)
    await expect(machine.request('test:echo', 'lane', [10n])).rejects.toBeInstanceOf(
      GuiMachineRequestInvalidError,
    )
    expect(open).not.toHaveBeenCalled()
  })
})
