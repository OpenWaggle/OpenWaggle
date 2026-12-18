/** The window's workspace file IPC: Host relays, the watch relay and the window's own handlers. */
import { realpathSync } from 'node:fs'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeAll, beforeEach, vi } from 'vitest'
import { WorkspaceFileDesktopActions } from '../../ports/workspace-file-desktop-actions'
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

/** How the Session Host answers a relayed call; it throws as a lost connection does. */
type HostAnswer = (
  channel: string,
  args: readonly unknown[],
) => { handled: boolean; result?: unknown }

interface WorkspaceFilesHarness {
  /** Every workspace service call of the window's own handlers: the method and its input. */
  calls: [string, unknown][]
  /** Every `git:working-tree-changed` the window sent its windows, as their working path. */
  treeChanges: string[]
  watched: [unknown, string][]
  unwatched: [number, string][]
  hostAuthorization: { handled: boolean; result?: string }
  hostDenies: boolean
  handlers: Map<string, (...args: unknown[]) => unknown>
  /** Channels the window answers with `typedHandle`, all by itself. */
  windowOnly: Set<string>
  relays: Map<string, HostRelay>
  host: HostAnswer
  /** Every call the window relayed itself, in order. */
  hostCalls: [string, readonly unknown[]][]
}

const hoistedHarness = vi.hoisted<WorkspaceFilesHarness>(() => ({
  calls: [],
  treeChanges: [],
  watched: [],
  unwatched: [],
  hostAuthorization: { handled: false },
  hostDenies: false,
  handlers: new Map(),
  windowOnly: new Set(),
  relays: new Map(),
  host: () => ({ handled: true }),
  hostCalls: [],
}))
export const harness: WorkspaceFilesHarness = hoistedHarness

vi.mock('../typed-ipc', () => ({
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
    hoistedHarness.hostCalls.push([channel, args])
    return hoistedHarness.host(channel, args)
  },
}))
// The real tree change broadcast, down to the windows it reaches.
vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: (channel: string, payload: { readonly workingPath: string }) => {
    if (channel === 'git:working-tree-changed') hoistedHarness.treeChanges.push(payload.workingPath)
  },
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

/** Records one call of the window's own handlers: the method and its input. */
const record =
  (method: string, result: () => unknown = () => undefined) =>
  (input?: unknown) =>
    Effect.sync(() => {
      hoistedHarness.calls.push([method, input])
      return result()
    })

/** A workspace service that records each call of the window's own handlers. */
function recordingService() {
  return fromPartial<WorkspaceFileServiceShape>({
    listExternalEditors: record('listExternalEditors', () => [
      { id: 'vscode', label: 'Visual Studio Code' },
      { id: 'zed', label: 'Zed' },
    ]),
  })
}

/** The window's desktop actions, recording each call. */
function recordingDesktopActions() {
  return WorkspaceFileDesktopActions.of({
    openFile: record('openFile'),
    openAbsoluteFile: record('openAbsoluteFile'),
    revealEntry: record('revealEntry'),
  })
}

const layer = Layer.mergeAll(
  Layer.succeed(WorkspaceFileService, recordingService()),
  Layer.succeed(WorkspaceFileDesktopActions, recordingDesktopActions()),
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
    Effect.Effect<
      unknown,
      unknown,
      WorkspaceFileService | WorkspaceFileDesktopActions | WorkspaceProjectAuthorization
    >,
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
  hoistedHarness.treeChanges.length = 0
  hoistedHarness.watched.length = 0
  hoistedHarness.unwatched.length = 0
  hoistedHarness.hostAuthorization = { handled: false }
  hoistedHarness.hostDenies = false
  hoistedHarness.host = () => ({ handled: true })
  hoistedHarness.hostCalls.length = 0
})
