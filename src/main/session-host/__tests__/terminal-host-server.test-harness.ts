import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isMachineStreamEvent } from '@shared/schemas/local-session-machine'
import type { TerminalAttachResult, TerminalPaneEvent } from '@shared/types/terminal'
import { terminalKeyOf } from '@shared/types/terminal'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { vi } from 'vitest'
import { makeConnectionTerminalEventSink } from '../../adapters/connection-terminal-event-sink'
import { makeNodePtyTerminalService } from '../../adapters/terminal/node-pty-terminal-service-core'
import { dispatchHostMachineRequest } from '../../application/host-ui-machine-work-dispatcher'
import { SessionHostEventHub } from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import { TerminalEventSink } from '../../ports/terminal-event-sink'
import { TerminalService } from '../../ports/terminal-service'
import { WorkspaceFileService } from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { GuiMachineConnection } from '../gui-machine-connection'
import type { LocalSessionClientSocket } from '../local-session-client-socket'
import { openLocalSessionConnection } from '../local-session-client-connection'
import type { LocalSessionHostPaths } from '../local-session-paths'
import { listenLocalSessionServer } from '../local-session-server'
import { installSessionHostEventRuntime } from '../session-host-events'

export const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

type OutputEvent = Extract<TerminalPaneEvent, { readonly type: 'output' }>

/** One window page, as its renderer pane would take the events GUI main hands it. */
export interface TestPage {
  readonly id: string
  readonly outputs: OutputEvent[]
  readonly others: TerminalPaneEvent[]
  /** When the renderer acknowledges a chunk: at once, after a delay in ms, or never. */
  ack: 'now' | number | 'never'
  alive: boolean
  /** Markers looked for as output arrives, and those seen. */
  readonly watch: Set<string>
  readonly seen: Set<string>
  tail: string
}

export function joined(page: TestPage) {
  return page.outputs.map((output) => output.data).join('')
}

export async function waitFor(check: () => boolean, timeoutMs: number, label: string) {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await delay(10)
  }
}

/** Waits for `marker` in the page's output without joining all of it on every check. */
export async function waitMarker(page: TestPage, marker: string, timeoutMs: number) {
  page.watch.add(marker)
  if (joined(page).includes(marker)) page.seen.add(marker)
  await waitFor(() => page.seen.has(marker), timeoutMs, `marker ${marker}`)
}

/** Offsets of one output generation follow on without a gap or an overlap. */
export function offsetGaps(outputs: readonly OutputEvent[]) {
  const gaps: string[] = []
  for (let index = 1; index < outputs.length; index += 1) {
    const previous = outputs[index - 1]
    const next = outputs[index]
    if (!previous || !next || previous.outputGeneration !== next.outputGeneration) continue
    if (previous.endOffset !== next.startOffset) {
      gaps.push(`${String(index)}: ${String(previous.endOffset)} -> ${String(next.startOffset)}`)
    }
  }
  return gaps
}

/**
 * A real Session Host server with the Host's terminal stack: the node-pty service, the connection
 * event sink and the machine dispatcher, as `NodePtyTerminalServiceLive` wires them (ADR 0079).
 */
export async function startTerminalHost(options: { readonly logsDir?: string } = {}) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-terminal-host-')))
  const credentialPath = path.join(root, 'credential')
  await fs.writeFile(credentialPath, 'a'.repeat(43))
  const paths: LocalSessionHostPaths = {
    stateRoot: root,
    legacyDatabasePath: path.join(root, 'legacy.sqlite'),
    databasePath: path.join(root, 'host.sqlite'),
    recoveryDatabasePath: path.join(root, 'recovery.sqlite'),
    credentialPath,
    endpoint: path.join(root, 'host.sock'),
    endpointDirectory: root,
    endpointCapabilityPath: null,
  }
  const services: { current: ReturnType<typeof makeNodePtyTerminalService> | null } = {
    current: null,
  }
  const sink = makeConnectionTerminalEventSink({
    acknowledgeOutput: (ack) => {
      const current = services.current
      if (current === null) return
      void Effect.runPromise(
        current.acknowledgeOutput(
          ack.ownerKey,
          ack.terminalId,
          ack.outputGeneration,
          ack.endOffset,
        ),
      ).catch(() => undefined)
    },
  })
  const service = makeNodePtyTerminalService(sink, {
    logsDir: options.logsDir ?? path.join(root, 'terminal-logs'),
    appVersion: '0.0.0-test',
  })
  services.current = service
  const layer = Layer.mergeAll(
    Layer.succeed(TerminalService, service),
    Layer.succeed(TerminalEventSink, sink),
    // Terminal requests reach no file service; the dispatcher names them for every area.
    Layer.succeed(WorkspaceFileService, fromPartial({})),
    Layer.succeed(WorkspaceProjectAuthorization, fromPartial({})),
  )
  const liveness = new SessionHostLiveness({ idleGracePeriodMs: 600_000, requestShutdown: vi.fn() })
  const eventHub = new SessionHostEventHub({ hostInstanceId: 'host-terminals' })
  // As the Host does: terminal operations read its drain and hold it through this runtime.
  const releaseRuntime = installSessionHostEventRuntime({ eventHub, liveness })
  const handle = await listenLocalSessionServer(paths.endpoint, {
    hostInstanceId: 'host-terminals',
    eventHub,
    liveness,
    authenticate: async () => ({ callerId: 'gui:local-user' }),
    dispatch: async () => ({}),
    dispatchMachine: ({ caller, negotiatedRevision, channel, args, connection, signal }) =>
      Effect.runPromise(
        dispatchHostMachineRequest({
          caller,
          channel,
          args,
          context: { connection, negotiatedRevision, signal },
        }).pipe(Effect.provide(layer)),
      ),
  })
  return {
    root,
    paths,
    service,
    liveness,
    record: (ownerKey: string, terminalId: string) =>
      service.records.get(terminalKeyOf(ownerKey, terminalId)),
    async stop() {
      await Effect.runPromise(service.closeAll()).catch(() => undefined)
      await service.dispose().catch(() => undefined)
      await handle.close()
      releaseRuntime()
      await fs.rm(root, { recursive: true, force: true })
    },
  }
}

/** GUI main as `ipc/terminal-handler.ts` relays: stream events to pages, acknowledgements back. */
export function startTerminalApp(paths: LocalSessionHostPaths) {
  const pages = new Map<string, TestPage>()
  const streamByTerminal = new Map<string, string>()
  const reconnectListeners = new Set<() => void>()
  let socket: LocalSessionClientSocket | null = null
  let connects = 0

  const acknowledge = (
    streamId: string,
    ownerKey: string,
    terminalId: string,
    event: OutputEvent,
  ) =>
    machine.acknowledge(streamId, {
      kind: 'terminal-output',
      ownerKey,
      terminalId,
      outputGeneration: event.outputGeneration,
      endOffset: event.endOffset,
    })

  /** `terminal:ack-output` from a renderer, on the stream its terminal's events came on. */
  const rendererAck = (ownerKey: string, terminalId: string, event: OutputEvent) => {
    const streamId = streamByTerminal.get(terminalKeyOf(ownerKey, terminalId))
    if (streamId !== undefined) acknowledge(streamId, ownerKey, terminalId, event)
  }

  const deliver = (
    page: TestPage,
    ownerKey: string,
    terminalId: string,
    event: TerminalPaneEvent,
  ) => {
    if (event.type !== 'output') {
      page.others.push(event)
      return
    }
    page.outputs.push(event)
    const window = page.tail + event.data
    for (const marker of page.watch) if (window.includes(marker)) page.seen.add(marker)
    page.tail = window.slice(-64)
    const { ack } = page
    if (ack === 'never') return
    if (ack === 'now') {
      rendererAck(ownerKey, terminalId, event)
      return
    }
    setTimeout(() => rendererAck(ownerKey, terminalId, event), ack)
  }

  const machine = new GuiMachineConnection(
    { paths, clientVersion: 'test' },
    {
      onStream: (kind, streamId, raw) => {
        if (kind !== 'terminal-event' || !isMachineStreamEvent('terminal-event', raw)) return
        streamByTerminal.set(terminalKeyOf(raw.ownerKey, raw.terminalId), streamId)
        let delivered = 0
        for (const surface of raw.surfaces) {
          const page = pages.get(surface)
          if (!page?.alive) continue
          delivered += 1
          deliver(page, raw.ownerKey, raw.terminalId, raw.event)
        }
        if (delivered === 0 && raw.event.type === 'output') {
          acknowledge(streamId, raw.ownerKey, raw.terminalId, raw.event)
        }
      },
      onConnected: () => {
        connects += 1
        if (connects === 1) return
        streamByTerminal.clear()
        for (const listener of reconnectListeners) listener()
      },
    },
    {
      open: async (options) => {
        const opened = await openLocalSessionConnection(options)
        socket = opened.socket
        return opened
      },
      refreshPaths: async (current) => current,
      wait: (milliseconds) => delay(Math.min(milliseconds, 20)),
    },
  )

  const lane = (ownerKey: string, terminalId: string) => `terminal:${ownerKey}:${terminalId}`
  return {
    pages,
    page(id: string, ack: TestPage['ack'] = 'now') {
      const page: TestPage = {
        id,
        outputs: [],
        others: [],
        ack,
        alive: true,
        watch: new Set(),
        seen: new Set(),
        tail: '',
      }
      pages.set(id, page)
      return page
    },
    onReconnected: (listener: () => void) => reconnectListeners.add(listener),
    dropSocket: () => socket?.destroy(),
    connects: () => connects,
    request: (channel: string, laneKey: string, args: readonly unknown[]) =>
      machine.request(channel, laneKey, args),
    async open(ownerKey: string, terminalId: string, pageId: string, extra: object = {}) {
      const input = { ownerKey, terminalId, cwd: os.tmpdir(), cols: 120, rows: 30, ...extra }
      const answer = await machine.request('terminal:open', lane(ownerKey, terminalId), [
        input,
        pageId,
      ])
      return fromPartial<TerminalAttachResult>(answer ?? {})
    },
    write: (ownerKey: string, terminalId: string, data: string) =>
      machine.request('terminal:write', lane(ownerKey, terminalId), [ownerKey, terminalId, data]),
    sendNow: (ownerKey: string, terminalId: string) =>
      machine.request('terminal:send-input-now', lane(ownerKey, terminalId), [
        ownerKey,
        terminalId,
      ]),
    lane,
    close: () => machine.close(),
  }
}

export type TerminalApp = ReturnType<typeof startTerminalApp>

/** A plain `sh` without a profile, so the prompt and echo are predictable. */
export const PLAIN_SHELL = { env: { SHELL: '/bin/sh', PS1: '$ ', ENV: '' } }

/** Opens a terminal on a page and waits until its shell runs what it is sent, without echo. */
export async function openReady(
  app: TerminalApp,
  ownerKey: string,
  terminalId: string,
  page: TestPage,
) {
  const snapshot = await app.open(ownerKey, terminalId, page.id, PLAIN_SHELL)
  await delay(500)
  await app.sendNow(ownerKey, terminalId)
  await app.write(ownerKey, terminalId, "stty -echo; PS1=''; printf 'REA''DY\\n'\n")
  await waitMarker(page, 'READY', 10_000)
  return snapshot
}
