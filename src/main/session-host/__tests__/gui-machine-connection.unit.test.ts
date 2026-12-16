import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import {
  GuiMachineConnection,
  type GuiMachineConnectionDependencies,
} from '../gui-machine-connection'
import { GuiMachineRequestInvalidError } from '../gui-machine-request'
import type { LocalSessionFrameReader } from '../local-session-client-connection'
import type { LocalSessionClientSocket } from '../local-session-client-socket'
import { LocalSessionClientProtocolError } from '../local-session-client-protocol-error'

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
    socket: fromPartial<LocalSessionClientSocket>({ destroy: vi.fn() }),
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

function missingHost() {
  return Object.assign(new Error('no Host'), { code: 'ENOENT' })
}

function rejected() {
  return new LocalSessionClientProtocolError(
    'authentication_failed',
    'Local Session authentication failed.',
    { errorKind: 'authentication', retryable: false },
  )
}

/** A machine connection on the test's fake clock, with requests that wait 10 s to connect. */
function timedMachine(open: GuiMachineConnectionDependencies['open']) {
  return new GuiMachineConnection(
    { paths, clientVersion: 'test' },
    { onStream: vi.fn(), onConnected: vi.fn() },
    {
      open,
      refreshPaths: async (current) => current,
      connectTimeoutMs: 10_000,
      now: () => Date.now(),
      wait: (milliseconds, signal) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, milliseconds)
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              resolve()
            },
            { once: true },
          )
        }),
    },
  )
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
  // A request every 5 ms gave 847 attempts in 5 s; with a rejected credential each one counted
  // toward the Host-wide authentication throttle.
  it.each([
    { refusal: 'a missing Host', error: () => missingHost(), atLeast: 12, atMost: 22 },
    { refusal: 'a rejected credential', error: () => rejected(), atLeast: 1, atMost: 3 },
  ])('makes few attempts against $refusal while requests keep waiting', async (input) => {
    vi.useFakeTimers()
    try {
      const open = vi.fn(async () => {
        throw input.error()
      })
      const machine = timedMachine(open)
      for (let elapsed = 0; elapsed < 5_000; elapsed += 5) {
        machine.request('test:echo', 'lane', []).catch(() => undefined)
        await vi.advanceTimersByTimeAsync(5)
      }
      machine.close()

      expect(open.mock.calls.length).toBeGreaterThanOrEqual(input.atLeast)
      expect(open.mock.calls.length).toBeLessThanOrEqual(input.atMost)
    } finally {
      vi.useRealTimers()
    }
  })

  // A request that arrived during an attempt waited out a 30 s sleep.
  it('starts a short sleep when a request waits as an attempt fails', async () => {
    vi.useFakeTimers()
    try {
      let failAttempt: () => void = () => undefined
      let blocking = false
      const open = vi.fn(async () => {
        if (!blocking) throw missingHost()
        await new Promise<void>((resolve) => {
          failAttempt = resolve
        })
        throw missingHost()
      })
      const machine = timedMachine(open)
      machine.request('test:echo', 'lane', [], { timeoutMs: 1 }).catch(() => undefined)
      // Ten failed attempts later the sleep between attempts is 30 s.
      await vi.advanceTimersByTimeAsync(30_000)
      blocking = true
      await vi.advanceTimersByTimeAsync(30_000)
      const attempts = open.mock.calls.length
      machine.request('test:echo', 'lane', []).catch(() => undefined)
      failAttempt()
      await vi.advanceTimersByTimeAsync(300)

      expect(open.mock.calls.length).toBe(attempts + 1)
      machine.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends the wait of a request that was not sent, and says so', async () => {
    const machine = timedMachine(async () => {
      throw missingHost()
    })
    const controller = new AbortController()
    const aborted = machine.request('test:echo', 'lane', [], { signal: controller.signal })
    controller.abort()

    await expect(aborted).rejects.toMatchObject({
      name: 'GuiMachineRequestAbortedError',
      sent: false,
    })
    await expect(machine.request('test:echo', 'lane', [], { timeoutMs: 10 })).rejects.toMatchObject(
      { name: 'GuiMachineRequestAbortedError', sent: false },
    )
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
