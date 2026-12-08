import { realpathSync } from 'node:fs'
import path from 'node:path'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import type { MachineStreamData } from '@shared/types/local-session-protocol'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceFileError } from '../../errors'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
  type WorkspaceFileWatchSubscriber,
} from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'
import type { HostMachineConnection, HostMachineStreamOptions } from '../host-machine-connection'
import { dispatchHostMachineRequest } from '../host-ui-machine-work-dispatcher'
import { NoopTerminalEventSinkLayer, NoopTerminalServiceLayer } from './terminal-service-test-layer'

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
      if (watcher.fail) {
        return Effect.fail(
          new WorkspaceFileError({ operation: 'watch', message: 'The folder cannot be watched.' }),
        )
      }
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
  NoopTerminalServiceLayer,
  NoopTerminalEventSinkLayer,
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

const watchAnswerSchema = Schema.Struct({ workingPath: Schema.String, streamId: Schema.String })

async function machine(
  desktop: ReturnType<typeof desktopConnection>,
  channel: 'workspace-files:watch' | 'workspace-files:unwatch',
  value: string,
) {
  const { result } = await Effect.runPromise(
    dispatchHostMachineRequest({
      caller: { callerId: 'gui:local-user' },
      channel,
      args: [{ kind: 'value', value }],
      context: { connection: desktop.connection, negotiatedRevision: 34 },
    }).pipe(Effect.provide(services)),
  )
  return result
}

/** Watches the folder for the desktop connection; answers the folder and the stream. */
async function watch(desktop: ReturnType<typeof desktopConnection>, folder: string) {
  const result = await machine(desktop, 'workspace-files:watch', folder)
  return decodeUnknownOrThrow(watchAnswerSchema, result.kind === 'value' ? result.value : null)
}

function unwatch(desktop: ReturnType<typeof desktopConnection>, streamId: string) {
  return machine(desktop, 'workspace-files:unwatch', streamId)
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
    const answer = await watch(desktop, PROJECT_PATH)

    expect(answer).toEqual({
      workingPath: canonicalProject,
      streamId: 'connection-1-stream-1',
    })
    expect([...watcher.subscribers.keys()]).toEqual(['connection-1-stream-1'])
  })

  // A window that reads slowly must cost the Host one waiting frame per folder, not a queue.
  it('merges changes into the next frame while one waits for credit, latest wins', async () => {
    const desktop = desktopConnection('connection-2')
    const value = await watch(desktop, PROJECT_PATH)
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
    const value = await watch(desktop, PROJECT_PATH)

    await unwatch(other, value.streamId)
    expect(watcher.unwatched).toEqual([])

    await unwatch(desktop, value.streamId)
    await vi.waitFor(() => expect(watcher.unwatched).toEqual([value.streamId]))
    expect(desktop.streams[0]?.closed).toBe(true)
  })

  it('stops the watches of a connection that closes', async () => {
    const desktop = desktopConnection('connection-5')
    const first = await watch(desktop, PROJECT_PATH)
    const second = await watch(desktop, PROJECT_PATH)

    desktop.close()

    await vi.waitFor(() => expect(watcher.unwatched).toEqual([first.streamId, second.streamId]))
    expect(watcher.subscribers.size).toBe(0)
  })

  it('closes the stream of a watch that could not start', async () => {
    const desktop = desktopConnection('connection-6')
    watcher.fail = true

    await expect(watch(desktop, PROJECT_PATH)).rejects.toThrow('The folder cannot be watched.')
    expect(desktop.streams[0]?.closed).toBe(true)
  })

  it('refuses a folder the Host does not authorize, before opening a stream', async () => {
    const desktop = desktopConnection('connection-7')

    await expect(watch(desktop, path.dirname(PROJECT_PATH))).rejects.toThrow(
      'Project path is not authorized',
    )
    expect(desktop.streams).toEqual([])
  })
})
