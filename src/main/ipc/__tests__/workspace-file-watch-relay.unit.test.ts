import { EventEmitter } from 'node:events'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'

interface FakeMachineConnection {
  readonly requests: [string, unknown[]][]
  streams: number
  /** How many of the next watches the Host refuses. */
  refuseWatches: number
  /** How many of the next watches the Host answers with a folder that is gone. */
  goneWatches: number
  beforeAnswer: (() => void) | null
  onStream: ((streamId: string, event: unknown) => void) | null
  onReconnected: (() => void) | null
}

const machine = vi.hoisted<FakeMachineConnection>(() => ({
  requests: [],
  streams: 0,
  refuseWatches: 0,
  goneWatches: 0,
  beforeAnswer: null,
  onStream: null,
  onReconnected: null,
}))

vi.mock('../../session-host/gui-machine-client', () => ({
  requestGuiMachine: async (channel: string, _laneKey: string, args: unknown[]) => {
    machine.requests.push([channel, args])
    if (channel !== 'workspace-files:watch') return undefined
    if (machine.refuseWatches > 0) {
      machine.refuseWatches -= 1
      throw new Error('The folder cannot be watched.')
    }
    if (machine.goneWatches > 0) {
      machine.goneWatches -= 1
      return { type: 'folder-missing', message: "This Session's worktree folder no longer exists." }
    }
    machine.streams += 1
    machine.beforeAnswer?.()
    return { workingPath: `/real${String(args[0])}`, streamId: `stream-${String(machine.streams)}` }
  },
  onGuiMachineStream: (_kind: string, handler: (streamId: string, event: unknown) => void) => {
    machine.onStream = handler
  },
  onGuiMachineReconnected: (listener: () => void) => {
    machine.onReconnected = listener
  },
}))

const { installWorkspaceFileWatchRelay, unwatchWorkspaceFolder, watchWorkspaceFolder } =
  await import('../workspace-file-watch-relay')
installWorkspaceFileWatchRelay()

/** A window whose `destroyed` listeners can be counted, and which can close. */
function window(id: number) {
  const events = new EventEmitter()
  const sent: WorkspaceFilesChangedEvent[] = []
  let destroyed = false
  const surface = fromPartial<RendererSurface>({
    id,
    isDestroyed: () => destroyed,
    once(event: string, listener: () => void) {
      events.once(event, listener)
      return surface
    },
    removeListener(event: string, listener: () => void) {
      events.removeListener(event, listener)
      return surface
    },
    send: (_channel: string, event: WorkspaceFilesChangedEvent) => {
      sent.push(event)
    },
  })
  return {
    surface,
    sent,
    destroyedListeners: () => events.listenerCount('destroyed'),
    close: () => {
      destroyed = true
      events.emit('destroyed')
    },
    /** Gone without a `destroyed` event reaching the relay, as after a missed listener. */
    vanish: () => {
      destroyed = true
    },
  }
}

function hostChange(streamId: string, ...paths: string[]) {
  machine.onStream?.(streamId, { workingPath: '/real/project', paths, overflow: false })
}

function requests(channel: string) {
  return machine.requests.filter(([name]) => name === channel).map(([, args]) => args)
}

beforeEach(() => {
  machine.requests.length = 0
  machine.refuseWatches = 0
  machine.goneWatches = 0
  machine.beforeAnswer = null
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the window half of the Files panel watcher', () => {
  it('holds one Host stream per folder and sends its changes to every watching window', async () => {
    const first = window(1)
    const second = window(2)
    await expect(watchWorkspaceFolder(first.surface, '/project')).resolves.toBe('/real/project')
    await watchWorkspaceFolder(second.surface, '/project')
    expect(requests('workspace-files:watch')).toEqual([['/project']])

    hostChange(`stream-${String(machine.streams)}`, 'a.ts')
    expect(first.sent).toEqual([{ workingPath: '/real/project', paths: ['a.ts'], overflow: false }])
    expect(second.sent).toEqual(first.sent)

    await unwatchWorkspaceFolder(1, '/project')
    expect(requests('workspace-files:unwatch')).toEqual([])
    await unwatchWorkspaceFolder(2, '/project')
    expect(requests('workspace-files:unwatch')).toEqual([[`stream-${String(machine.streams)}`]])
  })

  // QA round 21: a worktree removed outside OpenWaggle made each watch a refusal the window logged.
  it('passes on a folder that is gone, holding no stream, and asks the Host again next time', async () => {
    const page = window(30)
    machine.goneWatches = 1
    await expect(watchWorkspaceFolder(page.surface, '/gone')).resolves.toEqual({
      type: 'folder-missing',
      message: "This Session's worktree folder no longer exists.",
    })
    expect(page.destroyedListeners()).toBe(0)

    await expect(watchWorkspaceFolder(page.surface, '/gone')).resolves.toBe('/real/gone')
    expect(requests('workspace-files:watch')).toEqual([['/gone'], ['/gone']])
    await unwatchWorkspaceFolder(page.surface.id, '/gone')
  })

  it('leaves no destroyed listener on a window that watched and stopped 20 times (#592)', async () => {
    const page = window(20)
    for (let round = 0; round < 20; round += 1) {
      await watchWorkspaceFolder(page.surface, '/project/listeners')
      expect(page.destroyedListeners()).toBe(1)
      await unwatchWorkspaceFolder(page.surface.id, '/project/listeners')
    }

    expect(page.destroyedListeners()).toBe(0)
  })

  it('adds one destroyed listener for a window that watches the same folder twice', async () => {
    const page = window(21)
    await Promise.all([
      watchWorkspaceFolder(page.surface, '/project/twice'),
      watchWorkspaceFolder(page.surface, '/project/twice'),
    ])

    expect(page.destroyedListeners()).toBe(1)
    expect(requests('workspace-files:watch')).toEqual([['/project/twice']])
    await unwatchWorkspaceFolder(page.surface.id, '/project/twice')
    expect(page.destroyedListeners()).toBe(0)
  })

  it('stops the watches of a window that closes, one listener per folder', async () => {
    const page = window(22)
    await watchWorkspaceFolder(page.surface, '/project/closing-a')
    await watchWorkspaceFolder(page.surface, '/project/closing-b')
    expect(page.destroyedListeners()).toBe(2)

    page.close()

    await vi.waitFor(() => expect(requests('workspace-files:unwatch')).toHaveLength(2))
    expect(page.destroyedListeners()).toBe(0)
  })

  it('takes no listener for a watch the Host refused, and asks the Host again next time', async () => {
    const page = window(23)
    machine.refuseWatches = 1

    await expect(watchWorkspaceFolder(page.surface, '/project/refused')).rejects.toThrow(
      'The folder cannot be watched.',
    )
    expect(page.destroyedListeners()).toBe(0)
    await watchWorkspaceFolder(page.surface, '/project/refused')
    expect(requests('workspace-files:watch')).toEqual([['/project/refused'], ['/project/refused']])
    await unwatchWorkspaceFolder(page.surface.id, '/project/refused')
  })

  it('delivers a change that came before the answer naming its stream', async () => {
    const page = window(24)
    machine.beforeAnswer = () => hostChange(`stream-${String(machine.streams)}`, 'early.ts')

    await watchWorkspaceFolder(page.surface, '/project/early')

    expect(page.sent).toEqual([
      { workingPath: '/real/project', paths: ['early.ts'], overflow: false },
    ])
    await unwatchWorkspaceFolder(page.surface.id, '/project/early')
  })

  // The Host dropped every stream of the old connection: without this a watching window kept a
  // stale tree until the next change it happened to see.
  it('watches every folder again after a reconnect and tells its windows to read again', async () => {
    const page = window(25)
    await watchWorkspaceFolder(page.surface, '/project/resync')
    const oldStream = `stream-${String(machine.streams)}`
    expect(page.sent).toEqual([])

    machine.onReconnected?.()

    await vi.waitFor(() =>
      expect(page.sent).toEqual([
        { workingPath: '/real/project/resync', paths: [], overflow: true },
      ]),
    )
    expect(requests('workspace-files:watch')).toEqual([['/project/resync'], ['/project/resync']])
    hostChange(oldStream, 'stale.ts')
    expect(page.sent).toHaveLength(1)
    hostChange(`stream-${String(machine.streams)}`, 'fresh.ts')
    expect(page.sent.at(-1)?.paths).toEqual(['fresh.ts'])
    await unwatchWorkspaceFolder(page.surface.id, '/project/resync')
  })

  it('stops the Host stream when the window closed before the Host answered its watch', async () => {
    const page = window(26)
    machine.beforeAnswer = () => page.close()

    await watchWorkspaceFolder(page.surface, '/project/closed-early')

    const stream = `stream-${String(machine.streams)}`
    expect(requests('workspace-files:unwatch')).toEqual([[stream]])
    expect(page.destroyedListeners()).toBe(0)
    machine.onReconnected?.()
    await new Promise((resolve) => setImmediate(resolve))
    expect(requests('workspace-files:watch')).toEqual([['/project/closed-early']])
    hostChange(stream, 'late.ts')
    expect(page.sent).toEqual([])
  })

  it('stops the Host stream once a change finds every window of the folder gone', async () => {
    const page = window(27)
    await watchWorkspaceFolder(page.surface, '/project/vanished')
    const stream = `stream-${String(machine.streams)}`

    page.vanish()
    hostChange(stream, 'a.ts')

    await vi.waitFor(() => expect(requests('workspace-files:unwatch')).toEqual([[stream]]))
    expect(page.sent).toEqual([])
  })

  it('retries a watch the Host refuses after a reconnect, then resumes it', async () => {
    vi.useFakeTimers()
    const page = window(28)
    await watchWorkspaceFolder(page.surface, '/project/retried')
    machine.refuseWatches = 2

    machine.onReconnected?.()
    await vi.advanceTimersByTimeAsync(1_250)

    expect(requests('workspace-files:watch')).toHaveLength(4)
    expect(page.sent).toEqual([{ workingPath: '/real/project/retried', paths: [], overflow: true }])
    hostChange(`stream-${String(machine.streams)}`, 'fresh.ts')
    expect(page.sent.at(-1)?.paths).toEqual(['fresh.ts'])
    await unwatchWorkspaceFolder(page.surface.id, '/project/retried')
  })

  it('forgets a folder the Host keeps refusing, so the next view watches it afresh', async () => {
    vi.useFakeTimers()
    const page = window(29)
    await watchWorkspaceFolder(page.surface, '/project/gone')
    machine.refuseWatches = 4

    machine.onReconnected?.()
    await vi.advanceTimersByTimeAsync(5_250)

    expect(requests('workspace-files:watch')).toHaveLength(5)
    expect(page.sent).toEqual([{ workingPath: '/real/project/gone', paths: [], overflow: true }])
    expect(page.destroyedListeners()).toBe(0)
    await watchWorkspaceFolder(page.surface, '/project/gone')
    expect(requests('workspace-files:watch')).toHaveLength(6)
    expect(page.destroyedListeners()).toBe(1)
    await unwatchWorkspaceFolder(page.surface.id, '/project/gone')
  })

  /*
   * PR #610 round 8 review B, note 3: a folder that was gone at a reconnect kept its windows and
   * got no stream, so a worktree made again at the same path was not watched until its view
   * watched again or the Host reconnected once more. Round 9: a request that failed in between
   * ended the asking for good.
   */
  it('asks again for a folder that was gone at a reconnect, and watches it once it is back', async () => {
    vi.useFakeTimers()
    const page = window(31)
    await watchWorkspaceFolder(page.surface, '/project/remade')
    const readAgain = { workingPath: '/real/project/remade', paths: [], overflow: true }
    machine.goneWatches = 4

    machine.onReconnected?.()
    await vi.advanceTimersByTimeAsync(0)
    // The window is told at once, and its listing says that the folder is gone.
    expect(page.sent).toEqual([readAgain])
    expect(requests('workspace-files:watch')).toHaveLength(2)
    machine.refuseWatches = 1

    // After 250 ms (the request fails), 1 s and 4 s it asks every 5 s: gone, then back.
    await vi.advanceTimersByTimeAsync(250 + 1_000 + 4_000 + 5_000)
    expect(requests('workspace-files:watch')).toHaveLength(6)
    expect(page.sent).toEqual([readAgain])
    await vi.advanceTimersByTimeAsync(5_000)

    expect(requests('workspace-files:watch')).toHaveLength(7)
    expect(page.sent).toEqual([readAgain, readAgain])
    hostChange(`stream-${String(machine.streams)}`, 'fresh.ts')
    expect(page.sent.at(-1)?.paths).toEqual(['fresh.ts'])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(requests('workspace-files:watch')).toHaveLength(7)
    await unwatchWorkspaceFolder(page.surface.id, '/project/remade')
  })

  it('stops asking for a gone folder once its last window stops watching, without holding that up', async () => {
    vi.useFakeTimers()
    const page = window(32)
    await watchWorkspaceFolder(page.surface, '/project/stays-gone')
    machine.goneWatches = 50

    machine.onReconnected?.()
    await vi.advanceTimersByTimeAsync(250)
    expect(requests('workspace-files:watch')).toHaveLength(3)
    // No timer runs here: the unwatch does not wait for the next time the Host is asked.
    await unwatchWorkspaceFolder(page.surface.id, '/project/stays-gone')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(requests('workspace-files:watch')).toHaveLength(3)
    expect(page.destroyedListeners()).toBe(0)
  })
})
