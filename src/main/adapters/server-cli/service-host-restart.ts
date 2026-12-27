/**
 * A Session Host restart of a Host that a systemd user service runs (ADR 0110): systemd restarts
 * it, as `openwaggle update` does (`startHost`'s `service` mode), so the restart never launches a
 * Host that competes with the service's.
 */
import * as Effect from 'effect/Effect'
import { PlatformServicesLive } from '../../platform/platform-services'
import { makeServerSystem } from './server-system'
import { serviceRunsHost, startHost } from './standalone-update-host'

/** How to restart the service that runs the Host, or undefined when no enabled service does. */
export async function serviceHostRestarter() {
  const system = await Effect.runPromise(
    makeServerSystem().pipe(Effect.provide(PlatformServicesLive)),
  )
  if (!(await Effect.runPromise(serviceRunsHost(system)))) return undefined
  // The service mode never runs the launcher.
  return () => Effect.runPromise(startHost(system, 'service', ''))
}
