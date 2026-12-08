import type { DesktopServiceCommand, DesktopServiceResult } from '@shared/types/desktop-service'
import * as Effect from 'effect/Effect'
import { desktopUnavailableError } from '../application/desktop-service-errors'

/**
 * The broker must first prove a never-adopted or cleanly closed desktop owner and
 * hold its durable offline fence. No live browser tab may exist under that proof.
 * This adapter only answers presence inspections with "nothing native exists" and
 * accepts an owner's browser deletion; it never constructs Electron. Terminals run
 * in the Session Host since revision 35 (ADR 0079) and are not asked for here.
 */
export function makeOfflineDesktopCleanupExecutor() {
  return (command: DesktopServiceCommand) => {
    if (command.service === 'browser' && command.operation === 'deleteOwner') {
      if (!command.ownerKey.trim()) {
        const effect: Effect.Effect<DesktopServiceResult, Error> = Effect.fail(
          new Error('A Session owner is required.'),
        )
        return effect
      }
      const effect: Effect.Effect<DesktopServiceResult, Error> = Effect.succeed({
        service: 'browser',
        operation: 'deleteOwner',
        value: null,
      })
      return effect
    }
    if (command.service === 'browser' && command.operation === 'inspectOwner') {
      const effect: Effect.Effect<DesktopServiceResult, Error> = Effect.succeed({
        service: 'browser',
        operation: 'inspectOwner',
        value: { registered: false, previews: 0 },
      })
      return effect
    }
    const effect: Effect.Effect<DesktopServiceResult, Error> =
      Effect.fail(desktopUnavailableError())
    return effect
  }
}
