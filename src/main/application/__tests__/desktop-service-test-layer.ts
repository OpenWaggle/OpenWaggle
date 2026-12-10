import type { DesktopServiceCommand } from '@shared/types/desktop-service'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { NoopTerminalServiceLayer } from './terminal-service-test-layer'

/** No native resources exist in these application tests; unexpected desktop commands fail. */
export const NoopSessionDesktopLayer = Layer.mergeAll(
  NoopTerminalServiceLayer,
  Layer.succeed(
    DesktopServiceBroker,
    fromPartial<DesktopServiceBroker['Service']>({
      runWithMutationFence: <A, E, R>(_scope: unknown, operation: Effect.Effect<A, E, R>) =>
        operation,
      execute: (command: DesktopServiceCommand) => {
        if (command.service === 'browser' && command.operation === 'deleteOwner') {
          return Effect.succeed({ service: 'browser', operation: 'deleteOwner', value: null })
        }
        if (command.service === 'browser' && command.operation === 'inspectOwner') {
          return Effect.succeed({
            service: 'browser',
            operation: 'inspectOwner',
            value: { registered: false, previews: 0 },
          })
        }
        return Effect.die(new Error('Unexpected desktop command in Session lifecycle test'))
      },
    }),
  ),
)
