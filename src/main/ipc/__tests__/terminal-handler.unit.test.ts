import { EventEmitter } from 'node:events'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MachineHandleOptions {
  readonly laneKey?: (event: unknown, ...args: unknown[]) => string
  readonly prepareRemoteArgs?: (event: unknown, ...args: unknown[]) => readonly unknown[]
  readonly onRemoteFailure?: (error: unknown, remoteArgs: readonly unknown[]) => void
}

const mocks = vi.hoisted(() => ({
  machineHandles: new Map<string, MachineHandleOptions>(),
  sendHandlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  streamHandlers: new Map<string, (streamId: string, event: unknown) => void>(),
  reconnected: new Array<() => void>(),
  requestGuiMachine: vi.fn<
    (
      channel: string,
      laneKey: string,
      args: readonly unknown[],
      options?: unknown,
    ) => Promise<unknown>
  >(async () => undefined),
  acknowledge: vi.fn(),
  broadcast: vi.fn(),
  surfaces: new Map<number, { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }>(),
}))

vi.mock('../typed-ipc', () => ({
  machineHandle: (channel: string, options: MachineHandleOptions = {}) => {
    mocks.machineHandles.set(channel, options)
  },
  typedOn: (channel: string, handler: (...args: unknown[]) => Effect.Effect<unknown, unknown>) => {
    mocks.sendHandlers.set(channel, (...args: unknown[]) => Effect.runPromise(handler(...args)))
  },
}))
vi.mock('../../session-host/gui-machine-client', () => ({
  requestGuiMachine: mocks.requestGuiMachine,
  acknowledgeGuiMachineStream: mocks.acknowledge,
  onGuiMachineStream: (kind: string, handler: (streamId: string, event: unknown) => void) => {
    mocks.streamHandlers.set(kind, handler)
  },
  onGuiMachineReconnected: (listener: () => void) => {
    mocks.reconnected.push(listener)
  },
}))
vi.mock('../../desktop-shell/renderer-surfaces', () => ({
  rendererSurfaces: { fromId: (id: number) => mocks.surfaces.get(id) ?? null },
}))
vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: mocks.broadcast }))

const { cleanupTerminals, registerTerminalHandlers } = await import('../terminal-handler')
const {
  GuiMachineConnectionLostError,
  GuiMachineConnectionUnavailableError,
  GuiMachineRequestAbortedError,
} = await import('../../session-host/gui-machine-request')
const { LocalSessionClientProtocolError } =
  await import('../../session-host/local-session-client-protocol-error')

const OPEN_INPUT = { ownerKey: 'session-1', terminalId: 'main', cwd: '/repo', cols: 80, rows: 24 }

function windowSurface(id: number) {
  const sender = Object.assign(new EventEmitter(), { id })
  const surface = { send: vi.fn(), isDestroyed: () => false }
  mocks.surfaces.set(id, surface)
  return { event: { sender }, sender, surface }
}

function handle(channel: string) {
  const options = mocks.machineHandles.get(channel)
  if (!options) throw new Error(`${channel} is not relayed`)
  return {
    lane: (event: unknown, ...args: unknown[]) => options.laneKey?.(event, ...args),
    remoteArgs: (event: unknown, ...args: unknown[]) =>
      options.prepareRemoteArgs?.(event, ...args) ?? args,
    /** The call as the Host refused it, with what was sent. */
    refused: (error: unknown, event: unknown, ...args: unknown[]) => {
      const remoteArgs = options.prepareRemoteArgs?.(event, ...args) ?? args
      options.onRemoteFailure?.(error, remoteArgs)
    },
  }
}

function relay(kind: string, streamId: string, event: unknown) {
  mocks.streamHandlers.get(kind)?.(streamId, event)
}

const outputEvent = (surfaces: string[]) => ({
  ownerKey: 'session-1',
  terminalId: 'main',
  event: { type: 'output', data: 'hi', outputGeneration: 1, startOffset: 0, endOffset: 2 },
  surfaces,
})

let nextSurfaceId = 100

describe('the window relay for Host terminals', () => {
  beforeEach(() => {
    mocks.requestGuiMachine.mockClear()
    mocks.acknowledge.mockClear()
    mocks.broadcast.mockClear()
    mocks.machineHandles.clear()
    mocks.sendHandlers.clear()
    mocks.streamHandlers.clear()
    mocks.reconnected.length = 0
    registerTerminalHandlers()
    nextSurfaceId += 10
  })

  it('keeps one lane per terminal so its input stays in order', () => {
    const { event } = windowSurface(nextSurfaceId)
    expect(handle('terminal:write').lane(event, 'session-1', 'main', 'ls')).toBe(
      'terminal:session-1:main',
    )
    expect(handle('terminal:open').lane(event, OPEN_INPUT)).toBe('terminal:session-1:main')
    expect(handle('terminal:get-activity-snapshot').lane(event)).toBe('terminal-activity')
  })

  it('names the calling page, and a new page after a reload, detaching the page that ended', () => {
    const id = nextSurfaceId
    const { event, sender } = windowSurface(id)
    expect(handle('terminal:open').remoteArgs(event, OPEN_INPUT)).toEqual([OPEN_INPUT, `${id}.0`])
    expect(handle('terminal:detach').remoteArgs(event, 'session-1', 'main')).toEqual([
      'session-1',
      'main',
      `${id}.0`,
    ])

    sender.emit('did-navigate', {}, 'http://localhost/', 200, 'OK')

    expect(mocks.requestGuiMachine).toHaveBeenCalledWith(
      'terminal:detach-surface',
      `terminal-surface:${id}.0`,
      [`${id}.0`],
    )
    expect(handle('terminal:restart').remoteArgs(event, OPEN_INPUT)).toEqual([
      OPEN_INPUT,
      `${id}.1`,
    ])
  })

  it('keeps the page through a subframe load or an in-page navigation', () => {
    const id = nextSurfaceId
    const { event, sender } = windowSurface(id)
    handle('terminal:open').remoteArgs(event, OPEN_INPUT)

    // An iframe the page loads (an extension, a visualization, a file preview) starts loading in
    // the same WebContents; the page and its terminals stay.
    sender.emit('did-start-loading')
    sender.emit('did-navigate-in-page', {}, 'http://localhost/#files', true)

    expect(mocks.requestGuiMachine).not.toHaveBeenCalledWith(
      'terminal:detach-surface',
      expect.anything(),
      expect.anything(),
    )
    expect(handle('terminal:open').remoteArgs(event, OPEN_INPUT)).toEqual([OPEN_INPUT, `${id}.0`])
  })

  it('hands an event to the pages it names, and the renderer acknowledgement back to its stream', async () => {
    const id = nextSurfaceId
    const { event, surface } = windowSurface(id)
    handle('terminal:open').remoteArgs(event, OPEN_INPUT)

    relay('terminal-event', 'stream-1', outputEvent([`${id}.0`]))

    expect(surface.send).toHaveBeenCalledExactlyOnceWith('terminal:event', {
      ownerKey: 'session-1',
      terminalId: 'main',
      event: outputEvent([]).event,
    })
    expect(mocks.acknowledge).not.toHaveBeenCalled()
    await mocks.sendHandlers.get('terminal:ack-output')?.({}, 'session-1', 'main', 1, 2)
    expect(mocks.acknowledge).toHaveBeenCalledExactlyOnceWith('stream-1', {
      kind: 'terminal-output',
      ownerKey: 'session-1',
      terminalId: 'main',
      outputGeneration: 1,
      endOffset: 2,
    })
  })

  it('acknowledges at once a chunk no page could take, and detaches the page that left', () => {
    const id = nextSurfaceId
    const { event, sender } = windowSurface(id)
    handle('terminal:open').remoteArgs(event, OPEN_INPUT)
    sender.emit('destroyed')
    mocks.surfaces.delete(id)
    mocks.requestGuiMachine.mockClear()

    relay('terminal-event', 'stream-2', outputEvent([`${id}.0`]))

    expect(mocks.acknowledge).toHaveBeenCalledWith(
      'stream-2',
      expect.objectContaining({ outputGeneration: 1, endOffset: 2 }),
    )
    expect(mocks.requestGuiMachine).toHaveBeenCalledWith(
      'terminal:detach-surface',
      `terminal-surface:${id}.0`,
      [`${id}.0`],
    )
  })

  it('asks every pane to reattach after the machine connection comes back', () => {
    const id = nextSurfaceId
    const { event, surface } = windowSurface(id)
    handle('terminal:open').remoteArgs(event, OPEN_INPUT)

    for (const listener of mocks.reconnected) listener()

    expect(surface.send).toHaveBeenCalledWith('terminal:event', {
      ownerKey: 'session-1',
      terminalId: 'main',
      event: { type: 'reattach-required' },
    })
    expect(mocks.requestGuiMachine).toHaveBeenCalledWith(
      'terminal:get-activity-snapshot',
      'terminal-activity',
      [],
    )
  })

  it('forwards activity snapshots to every window', () => {
    const snapshot = { revision: 3, summaries: [], truncated: false }
    relay('terminal-activity', 'stream-3', snapshot)
    expect(mocks.broadcast).toHaveBeenCalledWith('terminal:activity-snapshot', snapshot)
  })

  it('asks the Host to close every terminal on a clean quit, and quits when it is unreachable', async () => {
    await cleanupTerminals()
    expect(mocks.requestGuiMachine).toHaveBeenCalledWith(
      'terminal:close-all',
      'terminal-quit',
      [],
      {
        timeoutMs: 30_000,
      },
    )

    mocks.requestGuiMachine.mockRejectedValueOnce(
      new GuiMachineConnectionUnavailableError('terminal:close-all'),
    )
    await expect(cleanupTerminals()).resolves.toBeUndefined()

    mocks.requestGuiMachine.mockRejectedValueOnce(new Error('process tree still running'))
    await expect(cleanupTerminals()).rejects.toThrow('process tree still running')
  })

  it('quits when a hung Host does not answer in time or a stopping Host refuses the close', async () => {
    mocks.requestGuiMachine.mockRejectedValueOnce(
      new GuiMachineRequestAbortedError('terminal:close-all', true, new Error('timed out')),
    )
    await expect(cleanupTerminals()).resolves.toBeUndefined()

    mocks.requestGuiMachine.mockRejectedValueOnce(
      new LocalSessionClientProtocolError('host_draining', 'The Session Host is stopping.'),
    )
    await expect(cleanupTerminals()).resolves.toBeUndefined()

    mocks.requestGuiMachine.mockRejectedValueOnce(
      new LocalSessionClientProtocolError('command_failed', 'process tree still running'),
    )
    await expect(cleanupTerminals()).rejects.toThrow('process tree still running')
  })

  it('forgets a pane whose terminal it closed or the Host reported closed', () => {
    const id = nextSurfaceId
    const { event, surface } = windowSurface(id)
    handle('terminal:open').remoteArgs(event, OPEN_INPUT)
    handle('terminal:open').remoteArgs(event, { ...OPEN_INPUT, terminalId: 'second' })
    handle('terminal:open').remoteArgs(event, { ...OPEN_INPUT, terminalId: 'third' })

    expect(handle('terminal:close').remoteArgs(event, 'session-1', 'main', false)).toEqual([
      'session-1',
      'main',
      false,
    ])
    relay('terminal-event', 'stream-4', {
      ownerKey: 'session-1',
      terminalId: 'second',
      event: { type: 'closed' },
      surfaces: [`${id}.0`],
    })
    surface.send.mockClear()
    for (const listener of mocks.reconnected) listener()

    const reattached = surface.send.mock.calls.map(([, payload]) => payload.terminalId)
    expect(reattached).toEqual(['third'])
  })

  it('names a stopping Host refusal when it asks the pane to open again, once', () => {
    const { event, surface } = windowSurface(nextSurfaceId)
    const draining = new LocalSessionClientProtocolError('host_draining', 'Stopping.')
    handle('terminal:open').refused(draining, event, OPEN_INPUT)
    // An open or a Retry that found no Host, or a Retry that failed as a toast: the refusal still
    // describes the pane.
    const lost = new GuiMachineConnectionLostError('terminal:open')
    handle('terminal:open').refused(lost, event, OPEN_INPUT)
    handle('terminal:open').refused(
      new GuiMachineConnectionUnavailableError('o'),
      event,
      OPEN_INPUT,
    )
    const absent = new GuiMachineConnectionUnavailableError('terminal:restart')
    handle('terminal:restart').refused(absent, event, OPEN_INPUT)
    const failed = new LocalSessionClientProtocolError('command_failed', 'No.')
    handle('terminal:restart').refused(failed, event, OPEN_INPUT)
    // A closed tab is not asked to open.
    const closed = { ...OPEN_INPUT, terminalId: 'closed' }
    handle('terminal:open').refused(draining, event, closed)
    handle('terminal:close').remoteArgs(event, 'session-1', 'closed', false)
    const other = { ...OPEN_INPUT, terminalId: 'other' }
    handle('terminal:open').refused(draining, event, other)
    handle('terminal:open').refused(failed, event, other)

    for (const listener of mocks.reconnected) listener()
    for (const listener of mocks.reconnected) listener()

    expect(surface.send.mock.calls.map(([, payload]) => payload)).toEqual([
      {
        ownerKey: 'session-1',
        terminalId: 'main',
        event: { type: 'reattach-required', refusal: 'host_draining' },
      },
      { ownerKey: 'session-1', terminalId: 'other', event: { type: 'reattach-required' } },
    ])
  })
})
