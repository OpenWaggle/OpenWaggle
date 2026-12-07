/*
 * Git channels run in the Session Host (ADR 0079): the window relays most of them and keeps only
 * the dialogs of revert all and stacked actions. These tests drive the window's registrations, and
 * the Host's own Git operations answer them in process, as the Host would over its connection.
 */

import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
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

/** Runs a Host UI Git call with the Host's own dispatcher, as the Session Host does. */
async function runOnHost(channel: string, args: readonly unknown[]) {
  mocks.hostCalls(channel, args)
  const { dispatchHostUiGitOperation, isHostUiGitChannel } =
    await import('../../application/host-ui-git-dispatcher')
  if (!isHostUiGitChannel(channel)) return { handled: false as const }
  const operation = dispatchHostUiGitOperation(channel, args, { negotiatedRevision: undefined })
  const result: unknown = await Effect.runPromise(Effect.provide(operation, hostLayer()))
  return { handled: true as const, result }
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

vi.mock('node:child_process', () => ({
  execFile: mocks.execFileMock,
}))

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
  ])
  return { ...handlers, invalidateGitStatusCache: statusCache.invalidateGitStatusCache }
}
