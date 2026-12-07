import { EventEmitter } from 'node:events'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'

interface FakeMachineConnection {
  readonly requests: [string, unknown[]][]
  streams: number
  failNextWatch: boolean
  beforeAnswer: (() => void) | null
  onStream: ((streamId: string, event: unknown) => void) | null
  onReconnected: (() => void) | null
}

const machine = vi.hoisted<FakeMachineConnection>(() => ({
  requests: [],
  streams: 0,
  failNextWatch: false,
  beforeAnswer: null,
  onStream: null,
  onReconnected: null,
}))

vi.mock('../../session-host/gui-machine-client', () => ({
  requestGuiMachine: async (channel: string, _laneKey: string, args: unknown[]) => {
    machine.requests.push([channel, args])
    if (channel !== 'workspace-files:watch') return undefined
    if (machine.failNextWatch) {
      machine.failNextWatch = false
      throw new Error('The folder cannot be watched.')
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
  const surface = fromPartial<RendererSurface>({
    id,
    isDestroyed: () => false,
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
    close: () => events.emit('destroyed'),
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
  machine.failNextWatch = false
  machine.beforeAnswer = null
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
    machine.failNextWatch = true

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
})
