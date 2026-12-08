import type {
  TerminalAttachResult,
  TerminalInputIdentity,
  TerminalInputIntent,
  TerminalOpenInput,
} from '@shared/types/terminal'
import type { MACHINE_V1_TERMINAL_CHANNELS } from '@shared/types/host-ui-machine-channels/terminal'
import { fromPartial } from '@total-typescript/shoehorn'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { type Mock, vi } from 'vitest'
import { type TerminalEventSink, terminalSurfaceIdOf } from '../../ports/terminal-event-sink'
import { TerminalService } from '../../ports/terminal-service'
import type { HostMachineConnection } from '../host-machine-connection'
import { dispatchTerminalMachineOperation } from '../host-ui-terminal-dispatcher'
import { NoopTerminalEventSinkLayer } from './terminal-service-test-layer'

type GenericMock = Mock<(...args: unknown[]) => unknown>
type ServiceMocks = Readonly<
  Record<
    | 'open'
    | 'getActivitySnapshot'
    | 'write'
    | 'sendInputNow'
    | 'acknowledgeOutput'
    | 'migrateOwner'
    | 'resize'
    | 'clear'
    | 'restart'
    | 'assessClose'
    | 'close'
    | 'closeAllForOwner'
    | 'closeAllUnderPath'
    | 'attachSurface'
    | 'detachTerminal'
    | 'detachSurface'
    | 'closeAll',
    GenericMock
  >
>

const mocks = vi.hoisted(() => ({
  service: {
    getActivitySnapshot: vi.fn<(...args: unknown[]) => unknown>(),
    open: vi.fn<(...args: unknown[]) => unknown>(),
    write: vi.fn<(...args: unknown[]) => unknown>(),
    sendInputNow: vi.fn<(...args: unknown[]) => unknown>(),
    acknowledgeOutput: vi.fn<(...args: unknown[]) => unknown>(),
    migrateOwner: vi.fn<(...args: unknown[]) => unknown>(),
    resize: vi.fn<(...args: unknown[]) => unknown>(),
    clear: vi.fn<(...args: unknown[]) => unknown>(),
    restart: vi.fn<(...args: unknown[]) => unknown>(),
    assessClose: vi.fn<(...args: unknown[]) => unknown>(),
    close: vi.fn<(...args: unknown[]) => unknown>(),
    closeAllForOwner: vi.fn<(...args: unknown[]) => unknown>(),
    closeAllUnderPath: vi.fn<(...args: unknown[]) => unknown>(),
    attachSurface: vi.fn<(...args: unknown[]) => unknown>(),
    detachTerminal: vi.fn<(...args: unknown[]) => unknown>(),
    detachSurface: vi.fn<(...args: unknown[]) => unknown>(),
    closeAll: vi.fn<(...args: unknown[]) => unknown>(),
  },
}))

export const serviceMocks: ServiceMocks = mocks.service

/** The page of the desktop app that calls, and the Host's name for it on this connection. */
export const PAGE_SURFACE = '42.0'
export const FAKE_SURFACE_ID = terminalSurfaceIdOf('connection-1', PAGE_SURFACE)
export const FAKE_ATTACH_RESULT: TerminalAttachResult = {
  history: 'restored scrollback',
  outputBytes: 0,
  outputGeneration: 1,
  readiness: { phase: 'awaiting-prompt', generation: 1 },
  running: true,
  processName: 'pnpm',
  ports: [5173],
  projectActionPending: false,
}

function recordWrite(
  ownerKey: string,
  terminalId: string,
  data: string,
  identity: TerminalInputIdentity | undefined,
  intent: TerminalInputIntent | undefined,
) {
  if (identity === undefined && intent === undefined) {
    serviceMocks.write(ownerKey, terminalId, data)
    return
  }
  if (intent === undefined) {
    serviceMocks.write(ownerKey, terminalId, data, identity)
    return
  }
  serviceMocks.write(ownerKey, terminalId, data, identity, intent)
}

const TestTerminalServiceLayer = Layer.succeed(
  TerminalService,
  TerminalService.of({
    getActivitySnapshot: () => {
      serviceMocks.getActivitySnapshot()
      return Effect.succeed({
        revision: 7,
        summaries: [
          {
            ownerKey: 'session-1',
            terminalId: 'main',
            activityStatus: 'running',
            processName: 'pnpm',
            ports: [5173],
            projectActionPending: false,
          },
        ],
        truncated: false,
      })
    },
    open: (input) => {
      serviceMocks.open(input)
      return Effect.succeed(FAKE_ATTACH_RESULT)
    },
    write: (ownerKey, terminalId, data, identity, intent) => {
      recordWrite(ownerKey, terminalId, data, identity, intent)
      return Effect.succeed({
        status: 'queued' as const,
        acceptedBytes: data.length,
        ...(identity === undefined ? {} : { identity }),
      })
    },
    sendInputNow: (ownerKey, terminalId, incarnation) => {
      if (incarnation === undefined) serviceMocks.sendInputNow(ownerKey, terminalId)
      else serviceMocks.sendInputNow(ownerKey, terminalId, incarnation)
      return Effect.succeed({ status: 'released', releasedBytes: 12 })
    },
    acknowledgeOutput: (ownerKey, terminalId, outputGeneration, endOffset) => {
      serviceMocks.acknowledgeOutput(ownerKey, terminalId, outputGeneration, endOffset)
      return Effect.void
    },
    migrateOwner: (fromOwnerKey, toOwnerKey) => {
      serviceMocks.migrateOwner(fromOwnerKey, toOwnerKey)
      return Effect.succeed({ terminalIds: ['main'] })
    },
    detachTerminal: (ownerKey, terminalId, surfaceId) => {
      serviceMocks.detachTerminal(ownerKey, terminalId, surfaceId)
      return Effect.void
    },
    resize: (ownerKey, terminalId, cols, rows) => {
      serviceMocks.resize(ownerKey, terminalId, cols, rows)
      return Effect.void
    },
    clear: (ownerKey, terminalId) => {
      serviceMocks.clear(ownerKey, terminalId)
      return Effect.void
    },
    restart: (input) => {
      serviceMocks.restart(input)
      return Effect.succeed(FAKE_ATTACH_RESULT)
    },
    assessClose: (ownerKey, terminalId) => {
      serviceMocks.assessClose(ownerKey, terminalId)
      return Effect.succeed({
        disposition: 'confirm',
        reason: 'active',
        processNames: ['pnpm'],
        ports: [5173],
      })
    },
    close: (ownerKey, terminalId, deleteHistory) => {
      serviceMocks.close(ownerKey, terminalId, deleteHistory)
      return Effect.void
    },
    closeAllForOwner: (ownerKey, deleteHistory) => {
      serviceMocks.closeAllForOwner(ownerKey, deleteHistory)
      return Effect.void
    },
    closeAllUnderPath: (directoryPath, deleteHistory) => {
      serviceMocks.closeAllUnderPath(directoryPath, deleteHistory)
      return Effect.void
    },
    runWithMutationFence: (_scope, operation) => operation,
    attachSurface: (terminalKey, surfaceId) => {
      serviceMocks.attachSurface(terminalKey, surfaceId)
      return Effect.void
    },
    detachSurface: (surfaceId) => {
      serviceMocks.detachSurface(surfaceId)
      return Effect.void
    },
    closeAll: () => {
      serviceMocks.closeAll()
      return Effect.void
    },
    hasLiveTerminals: () => false,
  }),
)

export const VALID_OPEN_INPUT: TerminalOpenInput = {
  ownerKey: 'session-1',
  terminalId: 'main',
  cwd: '/tmp/openwaggle-workspace',
  cols: 120,
  rows: 40,
}

const connection = fromPartial<HostMachineConnection>({
  connectionId: 'connection-1',
  onClose: () => () => undefined,
})

/** A terminal channel as the desktop app's machine connection reaches the Host. */
export function hostOperation(channel: (typeof MACHINE_V1_TERMINAL_CHANNELS)[number]) {
  return (...args: unknown[]) => {
    const operation: Effect.Effect<unknown, Error, TerminalService | TerminalEventSink> =
      dispatchTerminalMachineOperation(channel, args, { connection, negotiatedRevision: 34 })
    return Effect.runPromise(
      Effect.provide(operation, Layer.merge(TestTerminalServiceLayer, NoopTerminalEventSinkLayer)),
    )
  }
}

export function resetTerminalOperationTest() {
  for (const mock of Object.values(serviceMocks)) mock.mockReset()
}
