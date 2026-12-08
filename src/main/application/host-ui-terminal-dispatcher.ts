import { match } from '@diegogbrisa/ts-match'
import {
  HOST_UI_REVISION_34_TERMINAL_CHANNELS,
  MACHINE_V1_TERMINAL_CHANNELS,
  MACHINE_V1_TERMINAL_READ_ONLY_CHANNELS,
} from '@shared/types/host-ui-machine-channels/terminal'
import * as Effect from 'effect/Effect'
import type { TerminalEventSink } from '../ports/terminal-event-sink'
import type { TerminalService } from '../ports/terminal-service'
import type { HostMachineDispatchContext, HostUiDispatchContext } from './host-machine-connection'
import {
  closeAllTerminalsOperation,
  closeTerminalOperation,
  detachSurfaceOperation,
  detachTerminalOperation,
  migrateTerminalOwnerOperation,
  openTerminalOperation,
  resizeTerminalOperation,
  sendTerminalInputNowOperation,
  terminalActivitySnapshotOperation,
  terminalOwnerOperation,
  writeTerminalOperation,
} from './host-terminal-operations'
import { areaChannelGuard, unroutedAreaChannel } from './host-ui-area-dispatch'
import { requireHostUiArgCount } from './host-ui-operation-validation'
import { readTerminalsInDoubt, recoverTerminalsInDoubt } from './terminals-in-doubt'

/** Terminals in the Session Host (ADR 0079, package B). */
export const isHostUiTerminalChannel = areaChannelGuard(HOST_UI_REVISION_34_TERMINAL_CHANNELS)
export const isTerminalMachineChannel = areaChannelGuard(MACHINE_V1_TERMINAL_CHANNELS)
const isReadOnlyTerminalChannel = areaChannelGuard(MACHINE_V1_TERMINAL_READ_ONLY_CHANNELS)

export function dispatchHostUiTerminalOperation(
  channel: (typeof HOST_UI_REVISION_34_TERMINAL_CHANNELS)[number],
  _args: readonly unknown[],
  _context: HostUiDispatchContext,
) {
  return unroutedAreaChannel(channel)
}

/**
 * The desktop app's terminal requests, on its persistent machine connection. A terminal's
 * requests share one lane, so its input stays in order while another terminal closes.
 */
export function dispatchTerminalMachineOperation(
  channel: (typeof MACHINE_V1_TERMINAL_CHANNELS)[number],
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  const operation: Effect.Effect<unknown, Error, TerminalService | TerminalEventSink> =
    terminalMachineOperation(channel, args, context)
  return isReadOnlyTerminalChannel(channel) ? operation : Effect.uninterruptible(operation)
}

/**
 * A request races its connection's abort signal, and the connection aborts when the desktop app
 * quits or dies. Every terminal request that changes something runs to its end regardless: an
 * attach and its spawn, input already accepted, a close or the quit's close-all must not stop
 * between steps. Reads may stop.
 */
function terminalMachineOperation(
  channel: (typeof MACHINE_V1_TERMINAL_CHANNELS)[number],
  args: readonly unknown[],
  context: HostMachineDispatchContext,
) {
  return match(channel)
    .with('terminal:get-activity-snapshot', () => terminalActivitySnapshotOperation(args, context))
    .with('terminal:open', () => openTerminalOperation('open', args, context))
    .with('terminal:restart', () => openTerminalOperation('restart', args, context))
    .with('terminal:detach', () => detachTerminalOperation(args, context))
    .with('terminal:detach-surface', () => detachSurfaceOperation(args, context))
    .with('terminal:resize', () => resizeTerminalOperation(args, context))
    .with('terminal:clear', () => terminalOwnerOperation('clear', args, context))
    .with('terminal:assess-close', () => terminalOwnerOperation('assess-close', args, context))
    .with('terminal:close', () => closeTerminalOperation(args, context))
    .with('terminal:write', () => writeTerminalOperation(args, context))
    .with('terminal:send-input-now', () => sendTerminalInputNowOperation(args, context))
    .with('terminal:migrate-owner', () => migrateTerminalOwnerOperation(args, context))
    .with('terminal:close-all', () => closeAllTerminalsOperation(args, context))
    .with('terminal:read-in-doubt', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(readTerminalsInDoubt())),
    )
    .with('terminal:recover-in-doubt', () =>
      requireHostUiArgCount(args, 0).pipe(Effect.andThen(recoverTerminalsInDoubt())),
    )
    .exhaustive()
}
