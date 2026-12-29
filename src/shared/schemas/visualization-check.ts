import { Schema, SchemaCheck } from '@shared/schema'
import { MAX_AUTOMATIC_VISUALIZATION_CHECK_ROUNDS } from '../constants/visualization-check'

/** One source an automatic Visualization check fix Follow-up is about. */
export const visualizationCheckSourceSchema = Schema.Struct({
  sourcePath: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
  title: Schema.optionalKey(Schema.String),
})

/**
 * `MessageVisualizationCheckOrigin`: the sources whose failed Host check made the Host send this
 * message (ADR 0111). The Host records it from its own Follow-up, never from the message text, so
 * a prompt cannot claim to be one.
 */
export const messageVisualizationCheckOriginSchema = Schema.Struct({
  sources: Schema.Array(visualizationCheckSourceSchema),
})

/**
 * `VisualizationCheckFollowUpMarker`: set only by the Host on the Follow-up it queues after a failed
 * check, and kept on the Run that Follow-up starts. `round` counts the automatic Follow-ups in the
 * chain since a person's message or an agent's reply: 1 for the first, at most
 * `MAX_AUTOMATIC_VISUALIZATION_CHECK_ROUNDS`.
 */
export const visualizationCheckFollowUpMarkerSchema = Schema.Struct({
  round: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.between(1, MAX_AUTOMATIC_VISUALIZATION_CHECK_ROUNDS)),
  ),
  sources: Schema.Array(visualizationCheckSourceSchema),
})

/**
 * The value of a `VISUALIZATION_CHECK_STATUS_EVENT` event. `idle` clears the status of the source.
 */
export const visualizationCheckStatusValueSchema = Schema.Struct({
  sourcePath: Schema.String,
  state: Schema.Literals(['checking', 'fixing', 'idle']),
})
