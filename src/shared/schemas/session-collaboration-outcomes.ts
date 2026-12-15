import { Schema, SchemaCheck } from '@shared/schema'
import { DELEGATION_STATES } from '@shared/types/session-collaboration'
import { delegationVerificationOutcomeSchema } from './session-collaboration-control'

export const delegationUpdatedOutcomeSchema = Schema.Struct({
  operation: Schema.Literals([
    'delegation-submit',
    'delegation-request-revision',
    'delegation-accept',
    'delegation-cancel',
    'delegation-reopen',
    'delegation-state',
  ]),
  effect: Schema.Literal('delegation-updated'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  parentSessionId: Schema.String,
  workerSessionId: Schema.String,
  delegationState: Schema.Literals(DELEGATION_STATES),
  specificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
  specificationChanged: Schema.optionalKey(Schema.Boolean),
  /**
   * An accept that reopened the Delegation as `working` at once, because new work the parent sent
   * was still running on the Worker: that Run's id (ADR 0030, amended 2026-12-14).
   */
  reopenedForRunId: Schema.optionalKey(Schema.String),
})

export const delegationClaimsUpdatedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-claim'),
  effect: Schema.Literal('delegation-claims-updated'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  claimRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  conflictIds: Schema.Array(Schema.String),
})

export const delegationConflictAcknowledgedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-conflict-acknowledge'),
  effect: Schema.Literal('delegation-conflict-acknowledged'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  conflictId: Schema.String,
  acknowledgedAt: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
})

const delegationRevisionRequestSchema = Schema.Struct({
  parentSessionId: Schema.String,
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
})

export const delegationDependenciesUpdatedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-dependency'),
  effect: Schema.Literal('delegation-dependencies-updated'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  delegationState: Schema.Literals(DELEGATION_STATES),
  specificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  dependencyCount: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
  workerSessionId: Schema.String,
  revisionRequest: Schema.optional(delegationRevisionRequestSchema),
})

export const delegationAmendmentProposedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-propose-amendment'),
  effect: Schema.Literal('delegation-amendment-proposed'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  proposalId: Schema.String,
  baseSpecificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
})

export const delegationSpecificationAmendedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-amend'),
  effect: Schema.Literal('delegation-specification-amended'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  delegationState: Schema.Literals(DELEGATION_STATES),
  specificationRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  appliedProposalId: Schema.optionalKey(Schema.String),
  workerSessionId: Schema.String,
  revisionRequest: Schema.optional(delegationRevisionRequestSchema),
})

export const delegationVerificationRecordedOutcomeSchema = Schema.Struct({
  operation: Schema.Literal('delegation-verify'),
  effect: Schema.Literal('delegation-verification-recorded'),
  sessionId: Schema.String,
  delegationId: Schema.String,
  verificationId: Schema.String,
  submissionRevision: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.positive()),
  ),
  verificationOutcome: delegationVerificationOutcomeSchema,
  createdAt: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.nonNegative()),
  ),
})
