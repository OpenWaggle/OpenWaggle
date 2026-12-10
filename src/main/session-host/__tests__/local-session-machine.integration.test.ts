import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { HostUiWireValue } from '@shared/types/host-ui-protocol'
import type { MachineStreamKind } from '@shared/types/local-session-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostMachineConnection } from '../../application/host-machine-connection'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { GuiMachineConnection } from '../gui-machine-connection'
import { openLocalSessionConnection } from '../local-session-client-connection'
import { MAX_QUEUED_MACHINE_FRAMES_PER_LANE } from '../local-session-machine-lanes'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { type LocalSessionServerHandle, listenLocalSessionServer } from '../local-session-server'

const STREAM_FRAME_TEXT_BYTES = 256 * 1024
/** More than twice the 8 MiB stream credit, so it only arrives if the client returns credit. */
const STREAM_TOTAL_BYTES = 20 * 1024 * 1024
const STREAM_FRAMES = STREAM_TOTAL_BYTES / STREAM_FRAME_TEXT_BYTES

/** The frame number a test stream put first in its paths. */
function frameNumber(event: unknown) {
  if (typeof event !== 'object' || event === null || !('paths' in event)) return -1
  const paths = event.paths
  return Array.isArray(paths) && typeof paths[0] === 'string' ? Number(paths[0]) : -1
}

function answer(channel: string, value: unknown) {
  return { contract: 'machine-v1', channel, result: { kind: 'value', value } }
}

function firstText(args: readonly HostUiWireValue[]) {
  const first = args[0]
  return first?.kind === 'value' && typeof first.value === 'string' ? first.value : ''
}

async function streamChunks(connection: HostMachineConnection) {
  const stream = connection.openStream()
  const text = 'x'.repeat(STREAM_FRAME_TEXT_BYTES)
  for (let index = 0; index < STREAM_FRAMES; index += 1) {
    const queued = await stream.send({
      kind: 'workspace-files-changed',
      event: { workingPath: '/project', paths: [String(index), text], overflow: false },
    })
    if (!queued) throw new Error('The stream closed early.')
  }
  return stream.streamId
}

describe('Local Session machine connection', () => {
  let temporaryRoot = ''
  let paths: LocalSessionHostPaths
  let handle: LocalSessionServerHandle | null = null
  const machines: GuiMachineConnection[] = []
  let releaseSlow: () => void = () => undefined
  let slowStarted: () => void = () => undefined
  const log: string[] = []

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-machine-'))
    const credentialPath = path.join(temporaryRoot, 'credential')
    await fs.writeFile(credentialPath, 'a'.repeat(43))
    paths = {
      stateRoot: temporaryRoot,
      legacyDatabasePath: path.join(temporaryRoot, 'legacy.sqlite'),
      databasePath: path.join(temporaryRoot, 'host.sqlite'),
      recoveryDatabasePath: path.join(temporaryRoot, 'recovery.sqlite'),
      credentialPath,
      endpoint: path.join(temporaryRoot, 'host.sock'),
      endpointDirectory: temporaryRoot,
      endpointCapabilityPath: null,
    }
    log.length = 0
  })

  afterEach(async () => {
    for (const machine of machines.splice(0)) machine.close()
    if (handle) await handle.close()
    handle = null
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function listen() {
    handle = await listenLocalSessionServer(paths.endpoint, {
      hostInstanceId: 'host-current',
      eventHub: new SessionHostEventHub({ hostInstanceId: 'host-current' }),
      liveness: new SessionHostLiveness({ idleGracePeriodMs: 60_000, requestShutdown: vi.fn() }),
      authenticate: async () => ({ callerId: 'gui:local-user' }),
      dispatch: async () => ({}),
      dispatchMachine: async ({ channel, args, connection }) => {
        if (channel === 'test:slow') {
          log.push('slow started')
          await new Promise<void>((resolve) => {
            releaseSlow = resolve
            slowStarted()
          })
          log.push('slow ended')
          return answer(channel, 'slow')
        }
        if (channel === 'test:stream') return answer(channel, await streamChunks(connection))
        log.push(`echo ${firstText(args)}`)
        return answer(channel, firstText(args))
      },
    })
  }

  function connect(hooks: Partial<ConstructorParameters<typeof GuiMachineConnection>[1]> = {}) {
    const machine = new GuiMachineConnection(
      { paths, clientVersion: 'test' },
      { onStream: () => undefined, onConnected: () => undefined, ...hooks },
      {
        open: openLocalSessionConnection,
        refreshPaths: async (current) => current,
        wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds / 50)),
      },
    )
    machines.push(machine)
    return machine
  }

  function startSlow(machine: GuiMachineConnection, laneKey: string) {
    const started = new Promise<void>((resolve) => {
      slowStarted = resolve
    })
    const done = machine.request('test:slow', laneKey, [])
    return { started, done }
  }

  it('keeps the order of one lane while another lane runs beside it', async () => {
    await listen()
    const machine = connect()
    const slow = startSlow(machine, 'terminal-a')
    await slow.started
    const queued = machine.request('test:echo', 'terminal-a', ['after slow'])

    // A slow close on one terminal does not hold the keystrokes of another.
    await expect(machine.request('test:echo', 'terminal-b', ['beside'])).resolves.toBe('beside')
    expect(log).toEqual(['slow started', 'echo beside'])

    releaseSlow()
    await expect(slow.done).resolves.toBe('slow')
    await expect(queued).resolves.toBe('after slow')
    expect(log).toEqual(['slow started', 'echo beside', 'slow ended', 'echo after slow'])
  })

  // The 65th call on a lane failed to the renderer with machine_lane_backpressure.
  it('holds a lane flood on the client and answers all of it in order', async () => {
    await listen()
    const machine = connect()
    const slow = startSlow(machine, 'flooded')
    await slow.started
    const count = MAX_QUEUED_MACHINE_FRAMES_PER_LANE * 3
    const flood = Array.from({ length: count }, (_, index) =>
      machine.request('test:echo', 'flooded', [String(index)]),
    )

    await expect(machine.request('test:echo', 'other', ['beside'])).resolves.toBe('beside')
    releaseSlow()
    await expect(slow.done).resolves.toBe('slow')
    await expect(Promise.all(flood)).resolves.toEqual(
      Array.from({ length: count }, (_, index) => String(index)),
    )
    expect(log.filter((line) => line.startsWith('echo ') && line !== 'echo beside')).toEqual(
      Array.from({ length: count }, (_, index) => `echo ${index}`),
    )
  })

  // Stopping the wait does not stop the Host: an area cancels through a channel on another lane.
  it('ends the wait of a sent request while the Host still runs it', async () => {
    await listen()
    const machine = connect()
    const controller = new AbortController()
    const started = new Promise<void>((resolve) => {
      slowStarted = resolve
    })
    const waiting = machine.request('test:slow', 'slow-lane', [], { signal: controller.signal })
    await started
    controller.abort()

    await expect(waiting).rejects.toMatchObject({
      name: 'GuiMachineRequestAbortedError',
      sent: true,
    })
    await expect(machine.request('test:echo', 'cancel-lane', ['cancel'])).resolves.toBe('cancel')
    releaseSlow()
    await expect(machine.request('test:echo', 'slow-lane', ['after'])).resolves.toBe('after')
    expect(log).toEqual(['slow started', 'echo cancel', 'slow ended', 'echo after'])
  })

  it('delivers a stream past its credit, in order, as the client acknowledges it', async () => {
    await listen()
    const received: { kind: MachineStreamKind; streamId: string; number: number }[] = []
    const machine = connect({
      onStream: (kind, streamId, event) =>
        received.push({ kind, streamId, number: frameNumber(event) }),
    })

    const streamId = await machine.request('test:stream', 'stream', [])
    await vi.waitFor(() => expect(received).toHaveLength(STREAM_FRAMES))
    expect(received.map((frame) => frame.number)).toEqual(
      Array.from({ length: STREAM_FRAMES }, (_, index) => index),
    )
    expect(received.every((frame) => frame.streamId === streamId)).toBe(true)
    expect(received.every((frame) => frame.kind === 'workspace-files-changed')).toBe(true)
  })

  it('comes back after the Host socket closes and reports the reconnect once', async () => {
    await listen()
    const onConnected = vi.fn()
    const machine = connect({ onConnected })
    await expect(machine.request('test:echo', 'lane', ['first'])).resolves.toBe('first')
    expect(onConnected).toHaveBeenCalledOnce()

    await handle?.close()
    await listen()

    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(2), { timeout: 5_000 })
    await expect(machine.request('test:echo', 'lane', ['second'])).resolves.toBe('second')
    expect(onConnected).toHaveBeenCalledTimes(2)
  })
})
