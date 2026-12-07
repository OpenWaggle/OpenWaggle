import type { MachineGuiChannel } from '@shared/types/host-ui-machine-channels/revision-34'
import type { MachineStreamKind } from '@shared/types/local-session-protocol'
import type { MachineStreamOwnerAck } from '../application/host-machine-connection'
import { createLogger } from '../logger'
import { GuiMachineConnection } from './gui-machine-connection'
import { GuiMachineConnectionUnavailableError } from './gui-machine-request'
import type { LocalSessionHostPaths } from './local-session-paths'

const logger = createLogger('session-host/machine-connection')

type StreamHandler = (streamId: string, event: unknown) => void

const streamHandlers = new Map<MachineStreamKind, StreamHandler>()
const reconnectListeners = new Set<() => void>()
/** Whether a machine connection of this process has been up; any later one is a reconnect. */
let connectedBefore = false
let configured: GuiMachineConnection | null = null

function runGuarded(label: string, run: () => void) {
  try {
    run()
  } catch (error) {
    logger.warn(label, { error: error instanceof Error ? error.message : String(error) })
  }
}

const hooks = {
  onStream: (kind: MachineStreamKind, streamId: string, event: unknown) => {
    const handler = streamHandlers.get(kind)
    if (handler) runGuarded('A machine stream handler failed', () => handler(streamId, event))
  },
  onConnected: () => {
    if (connectedBefore) {
      for (const listener of [...reconnectListeners]) {
        runGuarded('A machine reconnect listener failed', listener)
      }
    }
    connectedBefore = true
  },
}

/**
 * Attaches the window's machine connection to a Host, or detaches it with `null`. The connection
 * opens on first use, so attaching adds no connection until machine work needs one.
 */
export function configureGuiMachineConnection(
  client: { readonly paths: LocalSessionHostPaths; readonly clientVersion: string } | null,
) {
  configured?.close()
  configured = client ? new GuiMachineConnection(client, hooks) : null
}

/** Sends a machine request over the window's connection; fails when it is not attached. */
export function requestGuiMachine(
  channel: MachineGuiChannel,
  laneKey: string,
  args: readonly unknown[],
) {
  if (!configured) return Promise.reject(new GuiMachineConnectionUnavailableError(channel))
  return configured.request(channel, laneKey, args)
}

/**
 * Receives the frames of every machine stream of `kind`, with their stream's id, which the Host
 * named in the answer that opened the stream. One handler per kind; returns its removal.
 */
export function onGuiMachineStream(kind: MachineStreamKind, handler: StreamHandler) {
  streamHandlers.set(kind, handler)
  return () => {
    if (streamHandlers.get(kind) === handler) streamHandlers.delete(kind)
  }
}

/** Sends a stream owner's acknowledgement, such as terminal output written, to the Host. */
export function acknowledgeGuiMachineStream(streamId: string, ack: MachineStreamOwnerAck) {
  configured?.acknowledge(streamId, ack)
}

/**
 * Runs `listener` each time the machine connection is back after it was down. The Host dropped
 * every stream of the old connection, so their owners open them again.
 */
export function onGuiMachineReconnected(listener: () => void) {
  reconnectListeners.add(listener)
  return () => reconnectListeners.delete(listener)
}
