import type { SchemaType } from '@shared/schema'
import type {
  parallelWaggleFuseCommandSchema,
  parallelWaggleKeepCommandSchema,
  parallelWaggleMemberReplySchema,
  parallelWaggleOperationCommandSchema,
  parallelWaggleOperationOutcomeSchema,
  parallelWaggleOperationRequestSchema,
  parallelWaggleOperationResponseSchema,
  parallelWaggleRejectedOutcomeSchema,
  parallelWaggleRunCommandSchema,
  parallelWaggleRunModelSchema,
} from '@shared/schemas/parallel-waggle-operations'

/*
 * The Parallel Waggle operations of the `parallel-waggle-v1` Local Session contract (v1.1, ADR
 * 0106), inferred from `@shared/schemas/parallel-waggle-operations`.
 */

export type ParallelWaggleOperationCommand = SchemaType<typeof parallelWaggleOperationCommandSchema>
export type ParallelWaggleRunCommand = SchemaType<typeof parallelWaggleRunCommandSchema>
export type ParallelWaggleRunModel = SchemaType<typeof parallelWaggleRunModelSchema>
export type ParallelWaggleFuseCommand = SchemaType<typeof parallelWaggleFuseCommandSchema>
export type ParallelWaggleKeepCommand = SchemaType<typeof parallelWaggleKeepCommandSchema>
export type ParallelWaggleOperationRequest = SchemaType<typeof parallelWaggleOperationRequestSchema>
export type ParallelWaggleOperationResponse = SchemaType<
  typeof parallelWaggleOperationResponseSchema
>
export type ParallelWaggleOperationOutcome = SchemaType<typeof parallelWaggleOperationOutcomeSchema>
export type ParallelWaggleRejectedOutcome = SchemaType<typeof parallelWaggleRejectedOutcomeSchema>
export type ParallelWaggleMemberReply = SchemaType<typeof parallelWaggleMemberReplySchema>
