/**
 * ParallelWaggleGroupEvents port: how the group service tells the windows a group changed. The
 * Host publishes the sessionless `parallel-waggle-group-changed` event; the service never knows
 * the transport.
 */
import type { ParallelWaggleGroupEvent } from '@shared/types/parallel-waggle'
import { Context, type Effect } from 'effect'

export interface ParallelWaggleGroupEventsShape {
  readonly publish: (event: ParallelWaggleGroupEvent) => Effect.Effect<void>
}

export class ParallelWaggleGroupEvents extends Context.Service<
  ParallelWaggleGroupEvents,
  ParallelWaggleGroupEventsShape
>()('@openwaggle/ParallelWaggleGroupEvents') {}
