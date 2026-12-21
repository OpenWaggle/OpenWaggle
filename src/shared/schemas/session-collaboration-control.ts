import { Schema, SchemaCheck } from '@shared/schema'
import {
  hasUniqueCollaborationStrings,
  hasUniqueCollaborationStructures,
  SESSION_COLLABORATION_COLLECTION_LIMIT,
} from '@shared/session-collaboration-collections'
import { SESSION_REPORT_REFERENCE_MAX_LENGTH } from '@shared/session-report-reference'
import {
  sessionInputIdSchema,
  sessionInputItemTextSchema,
  sessionInputJsonWithinLimit,
  sessionInputPathSchema,
  sessionInputTextSchema,
} from './session-input'
import { delegationSpecificationSchema } from './session-lifecycle'

const uniqueStringsSchema = Schema.Array(sessionInputItemTextSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
  Schema.check(
    Schema.makeFilter(
      (items) => hasUniqueCollaborationStrings(items) || 'Collaboration items must be unique.',
    ),
  ),
)

export const delegationEvidenceKindSchema = Schema.Literals([
  'observed-command',
  'workspace-diff',
  'artifact',
  'source-reference',
  'asserted-note',
])

export const delegationVerificationOutcomeSchema = Schema.Literals([
  'passed',
  'failed',
  'inconclusive',
])

export const reportTargetSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('upstream') }),
  Schema.Struct({ type: Schema.Literal('queen') }),
  Schema.Struct({ type: Schema.Literal('session'), sessionId: sessionInputIdSchema }),
  Schema.Struct({
    type: Schema.Literal('sessions'),
    sessionIds: Schema.Array(sessionInputIdSchema).pipe(
      Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
      Schema.check(
        Schema.makeFilter(
          (items) => hasUniqueCollaborationStrings(items) || 'Collaboration items must be unique.',
        ),
      ),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal('worker-reference'),
    reference: Schema.String.pipe(
      Schema.check(SchemaCheck.minLength(1)),
      Schema.check(SchemaCheck.maxLength(SESSION_REPORT_REFERENCE_MAX_LENGTH)),
    ),
  }),
])

export const reportCommandSchema = Schema.Struct({
  operation: Schema.Literal('report'),
  sessionId: sessionInputIdSchema,
  sourceRunId: Schema.optionalKey(sessionInputIdSchema),
  target: reportTargetSchema,
  input: Schema.Struct({
    text: sessionInputTextSchema,
    requestReply: Schema.Boolean,
    wake: Schema.optionalKey(Schema.Boolean),
    replyToReportId: Schema.optionalKey(sessionInputIdSchema),
  }),
})

export const delegationEvidenceSchema = Schema.Struct({
  kind: delegationEvidenceKindSchema,
  summary: sessionInputItemTextSchema,
  reference: Schema.optionalKey(sessionInputItemTextSchema),
  provenance: Schema.optionalKey(
    Schema.Record(sessionInputItemTextSchema, sessionInputItemTextSchema).pipe(
      Schema.check(Schema.makeFilter(sessionInputJsonWithinLimit)),
    ),
  ),
})

const delegationEvidenceCollectionSchema = Schema.Array(delegationEvidenceSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
  Schema.check(
    Schema.makeFilter(
      (items) =>
        hasUniqueCollaborationStructures(items) || 'Delegation evidence items must be unique.',
    ),
  ),
)

export const delegationSubmitCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-submit'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  summary: sessionInputItemTextSchema,
  evidence: delegationEvidenceCollectionSchema,
})

const revisedDelegationSpecificationSchema = Schema.Struct({
  objective: sessionInputTextSchema,
  deliverables: uniqueStringsSchema,
  acceptanceCriteria: uniqueStringsSchema,
  handoffContext: Schema.optionalKey(sessionInputTextSchema),
  resourceReferences: uniqueStringsSchema,
})

export const delegationRequestRevisionCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-request-revision'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  feedback: sessionInputTextSchema,
  revisedSpecification: Schema.optionalKey(revisedDelegationSpecificationSchema),
})

export const delegationAcceptCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-accept'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  note: Schema.optionalKey(sessionInputItemTextSchema),
})

export const delegationReopenCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-reopen'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  reason: sessionInputItemTextSchema,
})

export const delegationCancelCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-cancel'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  reason: sessionInputItemTextSchema,
})

export const delegationStateCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-state'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  state: Schema.Literals(['working', 'waiting', 'needs_attention']),
  reason: sessionInputItemTextSchema,
})

export const delegationClaimTargetSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('workspace-file'), path: sessionInputPathSchema }),
  Schema.Struct({ type: Schema.Literal('workspace-tree'), path: sessionInputPathSchema }),
  Schema.Struct({
    type: Schema.Literal('named-resource'),
    scope: Schema.Literals(['project', 'repository']),
    namespace: sessionInputIdSchema,
    name: sessionInputIdSchema,
  }),
])

export const delegationScopeClaimSchema = Schema.Struct({
  access: Schema.Literals(['read', 'write']),
  target: delegationClaimTargetSchema,
})

const delegationClaimsSchema = Schema.Array(delegationScopeClaimSchema).pipe(
  Schema.check(SchemaCheck.maxItems(SESSION_COLLABORATION_COLLECTION_LIMIT)),
  Schema.check(
    Schema.makeFilter(
      (items) => hasUniqueCollaborationStructures(items) || 'Delegation claims must be unique.',
    ),
  ),
)

export const delegationClaimCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-claim'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  claims: delegationClaimsSchema,
  reason: sessionInputItemTextSchema,
})

export const delegationConflictAcknowledgeCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-conflict-acknowledge'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  conflictId: sessionInputIdSchema,
  reason: sessionInputItemTextSchema,
})

export const delegationDependencyCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-dependency'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  action: Schema.Literals(['add', 'remove']),
  dependencyDelegationId: sessionInputIdSchema,
  requiredState: Schema.Literals(['ready_for_review', 'accepted']),
  reason: sessionInputItemTextSchema,
})

export const delegationProposeAmendmentCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-propose-amendment'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  baseSpecificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  specification: delegationSpecificationSchema,
  reason: sessionInputItemTextSchema,
})

export const delegationAmendCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-amend'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  expectedSpecificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  specification: delegationSpecificationSchema,
  reason: sessionInputItemTextSchema,
  proposalId: Schema.optionalKey(sessionInputIdSchema),
})

export const delegationVerifyCommandSchema = Schema.Struct({
  operation: Schema.Literal('delegation-verify'),
  sessionId: sessionInputIdSchema,
  delegationId: sessionInputIdSchema,
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  outcome: delegationVerificationOutcomeSchema,
  summary: sessionInputItemTextSchema,
  evidence: delegationEvidenceCollectionSchema,
})
