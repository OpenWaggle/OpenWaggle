import type { SchemaType } from '@shared/schema'
import type {
  messageVisualizationCheckOriginSchema,
  visualizationCheckFollowUpMarkerSchema,
  visualizationCheckSourceSchema,
  visualizationCheckStatusValueSchema,
} from '@shared/schemas/visualization-check'

export type VisualizationCheckSource = SchemaType<typeof visualizationCheckSourceSchema>

/** The sources whose failed Host check a message answers, shown on its transcript row. */
export type MessageVisualizationCheckOrigin = SchemaType<
  typeof messageVisualizationCheckOriginSchema
>

/** What the Host keeps on the automatic fix Follow-up it queues and on the Run it starts. */
export type VisualizationCheckFollowUpMarker = SchemaType<
  typeof visualizationCheckFollowUpMarkerSchema
>

export type VisualizationCheckStatusValue = SchemaType<typeof visualizationCheckStatusValueSchema>

/** What the transcript shows over a visualization: absent when nothing is checking or fixing it. */
export type VisualizationCheckStatus = Exclude<VisualizationCheckStatusValue['state'], 'idle'>
