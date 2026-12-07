/*
 * Git channels run in the Session Host (ADR 0079): the window relays most of them and keeps only
 * the dialogs of revert all and stacked actions. These tests drive the window's registrations, and
 * the Host's own Git operations answer them in process, as the Host would over its connection.
 */

import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import { type Mock, vi } from 'vitest'
import { unusedGitSessionStore } from '../../application/__tests__/git-host-test-services'
import type { dispatchHostUiGitOperation } from '../../application/host-ui-git-dispatcher'
import type { DesktopDialogsShape } from '../../ports/desktop-shell/dialogs'

type TestMock = ReturnType<typeof vi.fn>
type ShowMessageBoxMock = Mock<DesktopDialogsShape['showMessageBox']>

/** What the Host's Git operations need from the Host: its Session store, for Session-owned work. */
export type GitHostServices = Effect.Services<ReturnType<typeof dispatchHostUiGitOperation>>

interface HostRelayOptions {
  readonly prepareRemoteArgs?: (
    event: unknown,
    ...args: unknown[]
  ) => readonly unknown[] | Promise<readonly unknown[]>
  readonly afterRemote?: (result: unknown, ...args: unknown[]) => Effect.Effect<void, unknown>
}

interface GitHandlerMocks {
  readonly fromWebContentsMock: TestMock
  readonly execFileMock: TestMock
  readonly showMessageBoxMock: ShowMessageBoxMock
  readonly typedHandleMock: TestMock
  readonly hostCalls: Mock<(channel: string, args: readonly unknown[]) => void>
  readonly host: {
    layer: Layer.Layer<GitHostServices> | null
  }
}

const mocks: GitHandlerMocks = vi.hoisted(() => ({
  fromWebContentsMock: vi.fn(),
  execFileMock: vi.fn(),
  showMessageBoxMock: vi.fn(),
  typedHandleMock: vi.fn(),
  hostCalls: vi.fn(),
  host: { layer: null },
}))

export const fromWebContentsMock: TestMock = mocks.fromWebContentsMock
export const execFileMock: TestMock = mocks.execFileMock
export const showMessageBoxMock: ShowMessageBoxMock = mocks.showMessageBoxMock
export const typedHandleMock: TestMock = mocks.typedHandleMock
/** Each call the window made to the Session Host, as `(channel, args)`. */
export const hostCallsMock: TestMock = mocks.hostCalls

class RelayedHostResultDouble {
  readonly value: unknown

  constructor(value: unknown) {
    this.value = value
  }
}

/**
 * Runs a Host UI Git call as the Session Host does: through `dispatchHostUiRequest`, with each
 * argument and the answer carried as JSON over the wire.
 */
async function runOnHost(channel: string, args: readonly unknown[]) {
  mocks.hostCalls(channel, args)
  const [{ isHostUiGitChannel }, { dispatchHostUiRequest }, { toHostUiJsonValue }] =
    await Promise.all([
      import('../../application/host-ui-git-dispatcher'),
      import('../../application/host-ui-request-dispatcher'),
      import('@shared/host-ui-json'),
    ])
  if (!isHostUiGitChannel(channel)) return { handled: false as const }
  const request = dispatchHostUiRequest({
    caller: { callerId: 'gui:local-user' },
    negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
    request: {
      contractVersion: 1,
      requestId: `git-handler-${channel}`,
      channel,
      args: args.map((argument) =>
        argument === undefined
          ? { kind: 'undefined' as const }
          : {
              kind: 'value' as const,
              value: JSON.parse(JSON.stringify(toHostUiJsonValue(argument))),
            },
      ),
    },
  }).pipe(Effect.provide(hostLayer()))
  // The dispatcher's type names every Host service; Git work reaches only the Session store.
  const answer = await Effect.runPromise(
    fromAny<Effect.Effect<HostUiAnswer>, typeof request>(request),
  )
  const wire = answer.response.result
  const result: unknown = wire.kind === 'value' ? JSON.parse(JSON.stringify(wire.value)) : undefined
  return { handled: true as const, result }
}

interface HostUiAnswer {
  readonly response: {
    readonly result:
      | { readonly kind: 'value'; readonly value: unknown }
      | { readonly kind: 'undefined' }
  }
}

function hostRelay(channel: HostBackedGuiChannel, options: HostRelayOptions = {}) {
  return (event: unknown, ...args: unknown[]) =>
    Effect.promise(async () => {
      const remoteArgs = options.prepareRemoteArgs
        ? await options.prepareRemoteArgs(event, ...args)
        : args
      const remote = await runOnHost(channel, remoteArgs)
      if (!remote.handled) throw new Error(`"${channel}" is not a Session Host Git channel.`)
      if (options.afterRemote) await Effect.runPromise(options.afterRemote(remote.result, ...args))
      return remote.result
    })
}

vi.mock('../typed-ipc', () => ({
  RelayedHostResult: RelayedHostResultDouble,
  hostHandle: (channel: HostBackedGuiChannel, options?: HostRelayOptions) =>
    Reflect.apply(mocks.typedHandleMock, undefined, [channel, hostRelay(channel, options)]),
  relayingHandle: mocks.typedHandleMock,
  typedHandle: mocks.typedHandleMock,
}))

vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: runOnHost,
  invokeConfiguredHostUiRaw: runOnHost,
}))

/*
 * Git whose output can pass any buffer is streamed through `spawn` (the revert fingerprint). It
 * answers from the same `execFileMock`, so a test scripts every Git command in one place.
 */
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  const git = {
    execFile: mocks.execFileMock,
    spawn: (command: string, args: string[], options: unknown) => {
      const stdout = new PassThrough()
      const child = Object.assign(new EventEmitter(), { stdout })
      const answer = (error: unknown, output: unknown) => {
        const code =
          error === null || error === undefined
            ? 0
            : typeof Reflect.get(Object(error), 'code') === 'number'
              ? Reflect.get(Object(error), 'code')
              : 1
        // After the caller attached its listeners to the child it got back.
        setImmediate(() => {
          stdout.on('end', () => child.emit('close', code))
          stdout.end(typeof output === 'string' ? output : '')
        })
      }
      Reflect.apply(mocks.execFileMock, undefined, [command, args, options, answer])
      return child
    },
  }
  // The Host's module graph reads the rest of the module, and its default export, too.
  return { ...actual, ...git, default: { ...actual, ...git } }
})

vi.mock('../../desktop-shell/desktop-windows', () => ({
  desktopWindows: { fromSurface: mocks.fromWebContentsMock },
}))
vi.mock('../../desktop-shell/dialogs', () => ({
  desktopDialogs: { showMessageBox: mocks.showMessageBoxMock },
}))

/** The Session Host services Git operations reach; Session-owned work needs a real layer. */
export function provideGitHostServices(layer: Layer.Layer<GitHostServices>) {
  mocks.host.layer = layer
}

/** The window's handler for `name`, settled; a result relayed from the Host comes back unwrapped. */
export function registeredHandler(name: string) {
  const call = typedHandleMock.mock.calls.find((c: unknown[]) => c[0] === name)
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return async (...args: unknown[]) => {
    const result: unknown = await Effect.runPromise(handler(...args))
    return result instanceof RelayedHostResultDouble ? result.value : result
  }
}

/** A test of Session-owned work passes its Session store to `provideGitHostServices`. */
function hostLayer() {
  const layer: Layer.Layer<GitHostServices> = mocks.host.layer ?? unusedGitSessionStore()
  return layer
}

export function resetGitHandlerMocks() {
  typedHandleMock.mockReset()
  fromWebContentsMock.mockReset()
  fromWebContentsMock.mockReturnValue({ id: 'owner-window' })
  execFileMock.mockReset()
  showMessageBoxMock.mockReset()
  showMessageBoxMock.mockResolvedValue({ response: 0 })
  mocks.hostCalls.mockReset()
  mocks.host.layer = null
}

/** The window's Git registrations, with the Session Host's status cache the tests reset. */
export async function loadGitHandlers() {
  const [handlers, statusCache] = await Promise.all([
    import('../git'),
    import('../../services/git-status-cache'),
    // Loaded up front, so a test that times its first Git read does not time the module graph.
    import('../../application/host-ui-request-dispatcher'),
    import('../../application/host-ui-git-operations'),
  ])
  return { ...handlers, invalidateGitStatusCache: statusCache.invalidateGitStatusCache }
}
