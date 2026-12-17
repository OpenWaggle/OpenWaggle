import { match } from '@diegogbrisa/ts-match'
import { desktopRelayAnswerSchema } from '@shared/schemas/desktop-relay'
import { MACHINE_V1_DESKTOP_RELAY_CHANNELS } from '@shared/types/host-ui-machine-channels/desktop-relay'
import * as Effect from 'effect/Effect'
import { getSessionHostEventRuntime } from '../session-host/session-host-events'
import { type DesktopRelayHub, desktopRelayHub } from './desktop-relay'
import type { HostMachineDispatchContext } from './host-machine-connection'
import { areaChannelGuard } from './host-ui-area-dispatch'
import { oneInput, requireHostUiArgCount } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

/** The desktop relay's machine channels (ADR 0090). */
export const isDesktopRelayMachineChannel = areaChannelGuard(MACHINE_V1_DESKTOP_RELAY_CHANNELS)

export function dispatchDesktopRelayMachineOperation(
  channel: (typeof MACHINE_V1_DESKTOP_RELAY_CHANNELS)[number],
  args: readonly unknown[],
  context: HostMachineDispatchContext,
  relay: {
    readonly hub: DesktopRelayHub
    readonly hostInstanceId: () => string
  } = {
    hub: desktopRelayHub,
    hostInstanceId: () => getSessionHostEventRuntime().eventHub.hostInstanceId,
  },
) {
  const { hub } = relay
  return match(channel)
    .with('desktop-relay:attach', () =>
      Effect.gen(function* () {
        yield* requireHostUiArgCount(args, 0)
        return hub.attach(context.connection, relay.hostInstanceId())
      }),
    )
    .with('desktop-relay:answer', () =>
      oneInput(args, (input) =>
        Effect.gen(function* () {
          const answer = yield* decodeSessionOperationArgument(desktopRelayAnswerSchema, input)
          // An answer to a request that timed out or went to another connection changes nothing.
          hub.answer(context.connection.connectionId, answer)
        }),
      ),
    )
    .exhaustive()
}
