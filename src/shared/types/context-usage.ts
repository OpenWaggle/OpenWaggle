import type { SchemaType } from '@shared/schema'
import type {
  contextCompactionResultSchema,
  contextUsageSnapshotSchema,
  sessionUsageSummarySchema,
} from '@shared/schemas/context-usage'

export type SessionUsageSummary = SchemaType<typeof sessionUsageSummarySchema>
export type ContextUsageSnapshot = SchemaType<typeof contextUsageSnapshotSchema>
export type ContextCompactionResult = SchemaType<typeof contextCompactionResultSchema>

/**
 * What a manual compaction the window asked for did. A Session too small to compact is an
 * expected outcome with Pi's sentence, not a failed call.
 */
export type ManualCompactionOutcome =
  | { readonly status: 'compacted'; readonly result: ContextCompactionResult }
  | { readonly status: 'nothing-to-compact'; readonly message: string }
