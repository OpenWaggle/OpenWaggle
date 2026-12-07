/** The window's workspace file IPC: Host relays, the watch relay and the window's own handlers. */
import { realpathSync } from 'node:fs'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeAll, beforeEach, vi } from 'vitest'
import {
  WorkspaceFileService,
  type WorkspaceFileServiceShape,
} from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'

/** What `hostHandle` was given for one channel. */
interface HostRelay {
  readonly prepareRemoteArgs?: (event: unknown, ...args: unknown[]) => readonly unknown[]
  readonly afterRemote?: (result: unknown, ...args: unknown[]) => unknown
}

interface WorkspaceFilesHarness {
  /** Every workspace service call of the window's own handlers: the method and its input. */
  calls: [string, unknown][]
  invalidated: string[]
  watched: [unknown, string][]
  unwatched: [number, string][]
  hostAuthorization: { handled: boolean; result?: string }
  hostDenies: boolean
  handlers: Map<string, (...args: unknown[]) => unknown>
  /** Channels the window answers with `typedHandle`, all by itself. */
  windowOnly: Set<string>
  relays: Map<string, HostRelay>
  /** What the Session Host answers the next relayed read with. */
  hostRead: { handled: boolean; result?: unknown }
  hostReads: [string, readonly unknown[]][]
}

const hoistedHarness = vi.hoisted<WorkspaceFilesHarness>(() => ({
  calls: [],
  invalidated: [],
  watched: [],
  unwatched: [],
  hostAuthorization: { handled: false },
  hostDenies: false,
  handlers: new Map(),
  windowOnly: new Set(),
  relays: new Map(),
  hostRead: { handled: true },
  hostReads: [],
}))
export const harness: WorkspaceFilesHarness = hoistedHarness

vi.mock('../typed-ipc', () => ({
  GuiSessionHostNotAttachedError: class extends Error {},
  RelayedHostResult: class {
    readonly value: unknown
    constructor(value: unknown) {
      this.value = value
    }
  },
  typedHandle: (channel: string, handler: (...args: unknown[]) => unknown) => {
    hoistedHarness.windowOnly.add(channel)
    hoistedHarness.handlers.set(channel, handler)
  },
  relayingHandle: (channel: string, handler: (...args: unknown[]) => unknown) => {
    hoistedHarness.handlers.set(channel, handler)
  },
  hostHandle: (channel: string, options: HostRelay = {}) => {
    hoistedHarness.relays.set(channel, options)
  },
}))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: async () => {
    if (hoistedHarness.hostDenies) throw new Error('Host denied access')
    return hoistedHarness.hostAuthorization
  },
  invokeConfiguredHostUiRaw: async (channel: string, args: readonly unknown[]) => {
    hoistedHarness.hostReads.push([channel, args])
    return hoistedHarness.hostRead
  },
}))
vi.mock('../git/status-cache', () => ({
  invalidateGitStatusCache: (projectPath: string) => hoistedHarness.invalidated.push(projectPath),
}))
vi.mock('../workspace-file-watch-relay', () => ({
  installWorkspaceFileWatchRelay: () => undefined,
  watchWorkspaceFolder: async (surface: unknown, projectPath: string) => {
    hoistedHarness.watched.push([surface, projectPath])
    return `${projectPath}/canonical`
  },
  unwatchWorkspaceFolder: async (surfaceId: number, projectPath: string) => {
    hoistedHarness.unwatched.push([surfaceId, projectPath])
  },
}))

const { registerWorkspaceFileHandlers } = await import('../workspace-files-handler')

export const PROJECT_PATH = process.cwd()
export const canonicalProject = realpathSync(PROJECT_PATH)

/** A workspace service that records each call of the window's own handlers. */
function recordingService() {
  const record =
    (method: string, result: () => unknown = () => undefined) =>
    (input?: unknown) =>
      Effect.sync(() => {
        hoistedHarness.calls.push([method, input])
        return result()
      })
  return fromPartial<WorkspaceFileServiceShape>({
    listExternalEditors: record('listExternalEditors', () => [
      { id: 'vscode', label: 'Visual Studio Code' },
      { id: 'zed', label: 'Zed' },
    ]),
    openFile: record('openFile'),
    openAbsoluteFile: record('openAbsoluteFile'),
    revealEntry: record('revealEntry'),
  })
}

const layer = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, recordingService()),
  Layer.succeed(
    WorkspaceProjectAuthorization,
    WorkspaceProjectAuthorization.of({
      authorize: (projectPath) => validateAuthorizedProjectPath(projectPath, [PROJECT_PATH]),
    }),
  ),
)

export const SENDER = { id: 7 }

/** Runs a handler the window answers itself, as the window `SENDER` would. */
export function invoke(channel: string, ...args: unknown[]) {
  const handler = hoistedHarness.handlers.get(channel)
  if (!handler) throw new Error(`${channel} is not answered by the window`)
  const effect = fromAny<
    Effect.Effect<unknown, unknown, WorkspaceFileService | WorkspaceProjectAuthorization>,
    unknown
  >(handler({ sender: SENDER }, ...args))
  return Effect.runPromise(Effect.provide(effect, layer))
}

/** The relay `hostHandle` registered for a channel the Session Host answers. */
export function relay(channel: string) {
  const options = hoistedHarness.relays.get(channel)
  if (!options) throw new Error(`${channel} is not relayed to the Session Host`)
  return options
}

/** Runs a relay's step after the Host answered, as `hostHandle` does. */
export function afterHostAnswered(channel: string, result: unknown, ...args: unknown[]) {
  const effect = relay(channel).afterRemote?.(result, ...args)
  return effect
    ? Effect.runPromise(fromAny<Effect.Effect<unknown>, unknown>(effect))
    : Promise.resolve()
}

beforeAll(() => {
  registerWorkspaceFileHandlers()
})

beforeEach(() => {
  hoistedHarness.calls.length = 0
  hoistedHarness.invalidated.length = 0
  hoistedHarness.watched.length = 0
  hoistedHarness.unwatched.length = 0
  hoistedHarness.hostAuthorization = { handled: false }
  hoistedHarness.hostDenies = false
  hoistedHarness.hostRead = { handled: true }
  hoistedHarness.hostReads.length = 0
})
