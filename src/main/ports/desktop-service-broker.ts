import type {
  DesktopMutationScope,
  DesktopServiceCommand,
  DesktopServiceRequest,
  DesktopServiceResponse,
  DesktopServiceResult,
} from '@shared/types/desktop-service'
import { Context } from 'effect'
import type { Effect } from 'effect/Effect'

export interface DesktopServiceBrokerShape {
  readonly execute: (command: DesktopServiceCommand) => Effect<DesktopServiceResult, Error>
  readonly handleGuiRequest: (
    request: DesktopServiceRequest,
  ) => Effect<DesktopServiceResponse, Error>
  /**
   * Whether a desktop app is connected now: it holds the desktop lease, which lapses 15 s after
   * its last poll or heartbeat. The agent's browser tools use the app's browser while it is, and
   * the Session Host's headless browser otherwise (ADR 0092).
   */
  readonly desktopAttached: () => boolean
  readonly runWithMutationFence: <A, E, R>(
    scope: DesktopMutationScope,
    operation: Effect<A, E, R>,
  ) => Effect<A, E | Error, R>
  readonly close: () => void
}

export class DesktopServiceBroker extends Context.Service<
  DesktopServiceBroker,
  DesktopServiceBrokerShape
>()('@openwaggle/DesktopServiceBroker') {}
