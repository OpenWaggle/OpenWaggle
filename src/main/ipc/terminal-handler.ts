import { decodeUnknownOrThrow } from '@shared/schema'
import type { MachineStreamEvent } from '@shared/types/local-session-protocol'
import {
  type TerminalKey,
  type TerminalPaneEventPayload,
  type TerminalWindowEventPayload,
  terminalKeyOf,
} from '@shared/types/terminal'
import * as Effect from 'effect/Effect'
import { terminalOutputAckSchema } from '../application/host-terminal-schemas'
import { createLogger } from '../logger'
import {
  acknowledgeGuiMachineStream,
  onGuiMachineReconnected,
  onGuiMachineStream,
  requestGuiMachine,
} from '../session-host/gui-machine-client'
import {
  GuiMachineConnectionLostError,
  GuiMachineConnectionUnavailableError,
  GuiMachineRequestAbortedError,
} from '../session-host/gui-machine-request'
import { LocalSessionClientProtocolError } from '../session-host/local-session-client-protocol-error'
import { broadcastToWindows } from '../utils/broadcast'
import {
  forgetPage,
  forgetPane,
  notePaneOpenFailure,
  pageSurfaceOf,
  rememberPane,
  surfaceOfPage,
  takeAllPanes,
  watchTerminalPageLifecycle,
} from './terminal-page-surfaces'
import { machineHandle, typedOn } from './typed-ipc'

const logger = createLogger('terminal-handler')

/** How long a clean quit waits for the Session Host to close every terminal. */
const TERMINAL_QUIT_TIMEOUT_MS = 30_000
const ACTIVITY_LANE = 'terminal-activity'
const QUIT_LANE = 'terminal-quit'

/** One terminal's lane, so its input keeps its order while another terminal is slow. */
function terminalLane(ownerKey: unknown, terminalId: unknown) {
  return `terminal:${String(ownerKey)}:${String(terminalId)}`
}

/** The owner and id an open request names, before the Host checks them. */
function openInputTerminal(input: unknown) {
  if (typeof input !== 'object' || input === null) return null
  const ownerKey = 'ownerKey' in input ? input.ownerKey : undefined
  const terminalId = 'terminalId' in input ? input.terminalId : undefined
  return typeof ownerKey === 'string' && typeof terminalId === 'string'
    ? { ownerKey, terminalId }
    : null
}

function openInputLane(input: unknown) {
  const terminal = openInputTerminal(input)
  return terminalLane(terminal?.ownerKey, terminal?.terminalId)
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The stream each terminal's events came on: its output acknowledgements go back on it. */
const streamByTerminal = new Map<TerminalKey, string>()
let latestTerminalStream: string | null = null

function requestDetachPage(pageSurface: string) {
  forgetPage(pageSurface)
  requestGuiMachine('terminal:detach-surface', `terminal-surface:${pageSurface}`, [
    pageSurface,
  ]).catch((error: unknown) => {
    // A lost connection already detached every page of it on the Host.
    if (isConnectionGone(error)) return
    logger.warn('Terminal surface cleanup failed', { pageSurface, error: describe(error) })
  })
}

function acknowledgeOutput(
  streamId: string,
  ownerKey: string,
  terminalId: string,
  outputGeneration: number,
  endOffset: number,
) {
  acknowledgeGuiMachineStream(streamId, {
    kind: 'terminal-output',
    ownerKey,
    terminalId,
    outputGeneration,
    endOffset,
  })
}

/**
 * Hands one Host terminal event to the pages it names. GUI main keeps no output of its own: the
 * Host sends a terminal's next chunk only after a renderer acknowledged this one, so what waits
 * here towards a window is at most one chunk per terminal. A chunk no page could take is
 * acknowledged here, as one delivered to nobody, and the dead pages are detached.
 */
function relayTerminalEvent(streamId: string, event: MachineStreamEvent<'terminal-event'>) {
  const key = terminalKeyOf(event.ownerKey, event.terminalId)
  streamByTerminal.set(key, streamId)
  latestTerminalStream = streamId
  const payload: TerminalPaneEventPayload = {
    ownerKey: event.ownerKey,
    terminalId: event.terminalId,
    event: event.event,
  }
  let delivered = 0
  for (const pageSurface of event.surfaces) {
    const surface = surfaceOfPage(pageSurface)
    if (surface === null) {
      requestDetachPage(pageSurface)
      continue
    }
    try {
      surface.send('terminal:event', payload)
      // A closed terminal has nothing to reattach: a reattach would start a new shell.
      const pane = { ownerKey: payload.ownerKey, terminalId: payload.terminalId }
      if (payload.event.type === 'closed') forgetPane(pageSurface, pane)
      else rememberPane(pageSurface, pane)
      delivered += 1
    } catch (error) {
      logger.warn('A terminal event could not reach its window', { error: describe(error) })
      requestDetachPage(pageSurface)
    }
  }
  if (delivered === 0 && event.event.type === 'output') {
    const { outputGeneration, endOffset } = event.event
    acknowledgeOutput(streamId, event.ownerKey, event.terminalId, outputGeneration, endOffset)
  }
}

/** Reads the Host's activity snapshot again and sends it to every window. */
function refreshActivitySnapshot() {
  requestGuiMachine('terminal:get-activity-snapshot', ACTIVITY_LANE, []).then(
    (snapshot) => broadcastToWindows('terminal:activity-snapshot', snapshot),
    (error: unknown) => {
      if (!isConnectionGone(error)) {
        logger.warn('Terminal activity could not be read again', { error: describe(error) })
      }
    },
  )
}

/**
 * The Host dropped every stream and page of the old connection. Each pane that was watching a
 * terminal opens it again and redraws it from the snapshot.
 */
function requestReattach() {
  streamByTerminal.clear()
  latestTerminalStream = null
  for (const { pageSurface, panes } of takeAllPanes()) {
    const surface = surfaceOfPage(pageSurface)
    if (surface === null) continue
    for (const pane of panes) {
      // A pane a stopping Host refused learns it, so it may start its shell now.
      const refusal = pane.refusal === null ? {} : { refusal: pane.refusal }
      const reattach: TerminalWindowEventPayload = {
        ownerKey: pane.ownerKey,
        terminalId: pane.terminalId,
        event: { type: 'reattach-required', ...refusal },
      }
      try {
        surface.send('terminal:event', reattach)
      } catch (error) {
        logger.warn('A terminal pane could not be asked to reattach', { error: describe(error) })
      }
    }
  }
  refreshActivitySnapshot()
}

function isConnectionGone(error: unknown) {
  return (
    error instanceof GuiMachineConnectionUnavailableError ||
    error instanceof GuiMachineConnectionLostError
  )
}

/**
 * Session-bound terminals (ADR 0030) run in the Session Host (ADR 0079). The window relays each
 * channel over its persistent machine connection, one lane per terminal, and passes the Host's
 * terminal events and the renderer's output acknowledgements between the Host and its pages.
 */
export function registerTerminalHandlers() {
  registerTerminalRequestHandlers()
  registerTerminalStreamRelay()
}

function registerTerminalRequestHandlers() {
  machineHandle('terminal:get-activity-snapshot', { laneKey: () => ACTIVITY_LANE })
  for (const channel of ['terminal:open', 'terminal:restart'] as const) {
    machineHandle(channel, {
      laneKey: (_event, input) => openInputLane(input),
      prepareRemoteArgs: (event, input) => {
        watchTerminalPageLifecycle(event.sender, requestDetachPage)
        const pageSurface = pageSurfaceOf(event.sender.id)
        const terminal = openInputTerminal(input)
        if (terminal !== null) rememberPane(pageSurface, terminal)
        return [input, pageSurface]
      },
      onRemoteFailure: (error, [input, pageSurface]) => {
        const terminal = openInputTerminal(input)
        if (terminal === null || typeof pageSurface !== 'string') return
        notePaneOpenFailure(channel, error, pageSurface, terminal)
      },
    })
  }
  machineHandle('terminal:detach', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
    prepareRemoteArgs: (event, ownerKey, terminalId) => {
      const pageSurface = pageSurfaceOf(event.sender.id)
      forgetPane(pageSurface, { ownerKey, terminalId })
      return [ownerKey, terminalId, pageSurface]
    },
  })
  machineHandle('terminal:resize', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
  })
  machineHandle('terminal:clear', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
  })
  machineHandle('terminal:assess-close', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
  })
  machineHandle('terminal:close', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
    prepareRemoteArgs: (event, ownerKey, terminalId, deleteHistory) => {
      forgetPane(pageSurfaceOf(event.sender.id), { ownerKey, terminalId })
      return [ownerKey, terminalId, deleteHistory]
    },
  })
  machineHandle('terminal:write', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
  })
  machineHandle('terminal:send-input-now', {
    laneKey: (_event, ownerKey, terminalId) => terminalLane(ownerKey, terminalId),
  })
  machineHandle('terminal:migrate-owner', {
    laneKey: (_event, fromOwnerKey) => `terminal-owner:${fromOwnerKey}`,
  })
}

function registerTerminalStreamRelay() {
  onGuiMachineStream('terminal-event', relayTerminalEvent)
  onGuiMachineStream('terminal-activity', (_streamId, snapshot) => {
    broadcastToWindows('terminal:activity-snapshot', snapshot)
  })
  onGuiMachineReconnected(requestReattach)

  typedOn(
    'terminal:ack-output',
    (_event, ownerKey: string, terminalId: string, outputGeneration: number, endOffset: number) =>
      Effect.gen(function* () {
        const decoded = yield* Effect.try(() =>
          decodeUnknownOrThrow(terminalOutputAckSchema, {
            ownerKey,
            terminalId,
            outputGeneration,
            endOffset,
          }),
        )
        // Any terminal stream of the connection reaches the Host's acknowledgement; the
        // terminal's own one is preferred, as an owner migration can rename it meanwhile.
        const streamId =
          streamByTerminal.get(terminalKeyOf(decoded.ownerKey, decoded.terminalId)) ??
          latestTerminalStream
        if (streamId === null) return
        acknowledgeOutput(
          streamId,
          decoded.ownerKey,
          decoded.terminalId,
          decoded.outputGeneration,
          decoded.endOffset,
        )
      }),
  )
}

/**
 * Whether the Host keeps its terminals alone after this quit: it is unreachable, it did not answer
 * in time, or it is stopping and closes them in its own drain. Its reattach grace closes the rest.
 */
function hostOwnsTerminalsAlone(error: unknown) {
  return (
    isConnectionGone(error) ||
    error instanceof GuiMachineRequestAbortedError ||
    (error instanceof LocalSessionClientProtocolError && error.code === 'host_draining')
  )
}

/**
 * A clean quit asks the Session Host to close every terminal, keeping their history (ADR 0079).
 * A Host that cannot close them now owns them alone, so the quit goes on.
 */
export async function cleanupTerminals() {
  try {
    await requestGuiMachine('terminal:close-all', QUIT_LANE, [], {
      timeoutMs: TERMINAL_QUIT_TIMEOUT_MS,
    })
  } catch (error) {
    if (hostOwnsTerminalsAlone(error)) {
      logger.warn('The Session Host did not close terminals on quit; it closes them itself', {
        error: describe(error),
      })
      return
    }
    logger.error('Terminal cleanup on shutdown failed', { error: describe(error) })
    throw error
  }
}
