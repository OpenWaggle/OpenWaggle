import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { ParallelWaggleGroupEvents } from '../ports/parallel-waggle-group-events'
import { publishSessionHostEvent } from '../session-host/session-host-events'

/** Publishes a group change as the sessionless `parallel-waggle-group-changed` Host event (ADR 0100). */
export const HostParallelWaggleGroupEventsLive: Layer.Layer<ParallelWaggleGroupEvents> =
  Layer.succeed(
    ParallelWaggleGroupEvents,
    ParallelWaggleGroupEvents.of({
      publish: (event) =>
        Effect.sync(() =>
          publishSessionHostEvent({ kind: 'parallel-waggle-group-changed', event }),
        ),
    }),
  )
