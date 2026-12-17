import { Context, type Effect } from 'effect'

/**
 * This Environment's identity (ADR 0080): random, created once and kept across restarts, address
 * changes and renames. Optional: application code looks it up with `Effect.serviceOption`.
 */
export interface EnvironmentIdentityShape {
  readonly current: () => Effect.Effect<string, Error>
}

export class EnvironmentIdentity extends Context.Service<
  EnvironmentIdentity,
  EnvironmentIdentityShape
>()('@openwaggle/EnvironmentIdentity') {}
