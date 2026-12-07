import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import type { MachineStreamData } from '@shared/types/local-session-protocol'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
  type WorkspaceFileWatchSubscriber,
} from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'
import type { HostMachineConnection, HostMachineStreamOptions } from '../host-machine-connection'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'

const PROJECT_PATH = process.cwd()
const canonicalProject = realpathSync(PROJECT_PATH)

const watcher: {
  readonly subscribers: Map<string, WorkspaceFileWatchSubscriber>
  readonly unwatched: string[]
  fail: boolean
} = { subscribers: new Map(), unwatched: [], fail: false }

const service = fromPartial<WorkspaceFileServiceShape>({
  watch: ({ subscriber }: { readonly subscriber: WorkspaceFileWatchSubscriber }) =>
    Effect.suspend(() => {
      if (watcher.fail) return Effect.fail(fromAny(new Error('The folder cannot be watched.')))
      watcher.subscribers.set(subscriber.id, subscriber)
      return Effect.void
    }),
  unwatch: ({ subscriberId }: { readonly subscriberId: string }) =>
    Effect.sync(() => {
      watcher.subscribers.delete(subscriberId)
      watcher.unwatched.push(subscriberId)
    }),
})

const services = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, service),
  Layer.succeed(
    WorkspaceProjectAuthorization,
    WorkspaceProjectAuthorization.of({
      authorize: (projectPath) => validateAuthorizedProjectPath(projectPath, [PROJECT_PATH]),
    }),
  ),
)

/** A desktop connection whose stream sends wait until the test lets them through. */
function desktopConnection(connectionId: string) {
  const sent: WorkspaceFilesChangedEvent[] = []
  const credit: { release: (() => void)[] } = { release: [] }
  const closeListeners = new Set<() => void>()
  const streams: { closed: boolean; options: HostMachineStreamOptions }[] = []
  const connection = fromPartial<HostMachineConnection>({
    connectionId,
    openStream: (options: HostMachineStreamOptions = {}) => {
      const state = { closed: false, options }
      streams.push(state)
      const close = () => {
        if (state.closed) return
        state.closed = true
        options.onClose?.()
      }
      closeListeners.add(close)
      return {
        streamId: `${connectionId}-stream-${String(streams.length)}`,
        close,
        send: (data: MachineStreamData) =>
          new Promise<boolean>((resolve) => {
            if (data.kind === 'workspace-files-changed') sent.push(data.event)
            credit.release.push(() => resolve(!state.closed))
          }),
      }
    },
  })
  return {
    connection,
    sent,
    streams,
    /** The client read every frame so far. */
    readAll: () => {
      for (const release of credit.release.splice(0)) release()
    },
    close: () => {
      for (const close of closeListeners) close()
    },
  }
}

function machine(
  desktop: ReturnType<typeof desktopConnection>,
  channel: 'workspace-files:watch' | 'workspace-files:unwatch',
  value: unknown,
) {
  const effect = dispatchHostMachineRequest({
    caller: { callerId: 'gui:local-user' },
    channel,
    args: [{ kind: 'value', value: fromAny(value) }],
    context: { connection: desktop.connection, negotiatedRevision: 34 },
  }).pipe(Effect.provide(services))
  return Effect.runPromise(fromAny<Effect.Effect<{ result: unknown }>, typeof effect>(effect)).then(
    ({ result }) =>
      fromAny<{ kind: string; value: { streamId: string; workingPath: string } }, unknown>(result),
  )
}

function change(...paths: string[]) {
  return { workingPath: canonicalProject, paths, overflow: false }
}

beforeEach(() => {
  watcher.subscribers.clear()
  watcher.unwatched.length = 0
  watcher.fail = false
})

describe('the Files panel watcher as a machine stream', () => {
  it('answers the canonical folder and the stream its changes come on', async () => {
    const desktop = desktopConnection('connection-1')
    const answer = await machine(desktop, 'workspace-files:watch', PROJECT_PATH)

    expect(answer.value).toEqual({
      workingPath: canonicalProject,
      streamId: 'connection-1-stream-1',
    })
    expect([...watcher.subscribers.keys()]).toEqual(['connection-1-stream-1'])
  })

  // A window that reads slowly must cost the Host one waiting frame per folder, not a queue.
  it('merges changes into the next frame while one waits for credit, latest wins', async () => {
    const desktop = desktopConnection('connection-2')
    const { value } = await machine(desktop, 'workspace-files:watch', PROJECT_PATH)
    const subscriber = watcher.subscribers.get(value.streamId)

    subscriber?.deliver(change('a.ts'))
    subscriber?.deliver(change('b.ts'))
    subscriber?.deliver(change('c.ts', 'b.ts'))
    expect(desktop.sent).toEqual([change('a.ts')])

    desktop.readAll()
    await vi.waitFor(() => expect(desktop.sent).toHaveLength(2))
    expect(desktop.sent[1]).toEqual(change('b.ts', 'c.ts'))
    desktop.readAll()
  })

  it('stops watching when the window unwatches, and only its own connection can', async () => {
    const desktop = desktopConnection('connection-3')
    const other = desktopConnection('connection-4')
    const { value } = await machine(desktop, 'workspace-files:watch', PROJECT_PATH)

    await machine(other, 'workspace-files:unwatch', value.streamId)
    expect(watcher.unwatched).toEqual([])

    await machine(desktop, 'workspace-files:unwatch', value.streamId)
    await vi.waitFor(() => expect(watcher.unwatched).toEqual([value.streamId]))
    expect(desktop.streams[0]?.closed).toBe(true)
  })

  it('stops the watches of a connection that closes', async () => {
    const desktop = desktopConnection('connection-5')
    const first = await machine(desktop, 'workspace-files:watch', PROJECT_PATH)
    const second = await machine(desktop, 'workspace-files:watch', PROJECT_PATH)

    desktop.close()

    await vi.waitFor(() =>
      expect(watcher.unwatched).toEqual([first.value.streamId, second.value.streamId]),
    )
    expect(watcher.subscribers.size).toBe(0)
  })

  it('closes the stream of a watch that could not start', async () => {
    const desktop = desktopConnection('connection-6')
    watcher.fail = true

    await expect(machine(desktop, 'workspace-files:watch', PROJECT_PATH)).rejects.toThrow(
      'The folder cannot be watched.',
    )
    expect(desktop.streams[0]?.closed).toBe(true)
  })

  it('refuses a folder the Host does not authorize, before opening a stream', async () => {
    const desktop = desktopConnection('connection-7')

    await expect(
      machine(desktop, 'workspace-files:watch', path.dirname(PROJECT_PATH)),
    ).rejects.toThrow('Project path is not authorized')
    expect(desktop.streams).toEqual([])
  })
})
