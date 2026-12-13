import { SESSION_COLLABORATION_COLLECTION_LIMIT } from '@shared/session-collaboration-collections'
import {
  DELEGATION_CONFLICT_KINDS,
  DELEGATION_CONFLICT_STATUSES,
} from '@shared/types/session-delegation-query'
import { SESSION_QUERY_DISCOVERY_LIMIT } from '@shared/types/session-query'
import { Type } from 'typebox'
import {
  sessionsToolCatalogScope,
  sessionsToolProjectPath,
} from './sessions-tool-catalog-parameters'

/** The evidence a Worker submits or a reviewer records with a verification. */
export const delegationEvidenceParameter = Type.Array(
  Type.Object({
    kind: Type.Union([
      Type.Literal('observed-command'),
      Type.Literal('workspace-diff'),
      Type.Literal('artifact'),
      Type.Literal('source-reference'),
      Type.Literal('asserted-note'),
    ]),
    summary: Type.String(),
    reference: Type.Optional(Type.String()),
    provenance: Type.Optional(Type.Record(Type.String(), Type.String())),
  }),
  { maxItems: SESSION_COLLABORATION_COLLECTION_LIMIT, uniqueItems: true },
)

export const delegationVerifyParameter = Type.Object({
  action: Type.Literal('delegation_verify'),
  delegationId: Type.String(),
  submissionRevision: Type.Integer({ minimum: 1 }),
  outcome: Type.Union([
    Type.Literal('passed'),
    Type.Literal('failed'),
    Type.Literal('inconclusive'),
  ]),
  summary: Type.String({ minLength: 1 }),
  evidence: Type.Optional(delegationEvidenceParameter),
})

export const delegationsConflictsParameter = Type.Object({
  action: Type.Literal('delegations_conflicts'),
  catalogScope: sessionsToolCatalogScope,
  projectPath: sessionsToolProjectPath,
  parentSessionId: Type.Optional(Type.String()),
  workerSessionId: Type.Optional(Type.String()),
  delegationId: Type.Optional(Type.String()),
  kinds: Type.Optional(
    Type.Array(Type.Union([Type.Literal('live-overlap'), Type.Literal('merge-overlap')]), {
      maxItems: DELEGATION_CONFLICT_KINDS.length,
      uniqueItems: true,
    }),
  ),
  statuses: Type.Optional(
    Type.Array(
      Type.Union([
        Type.Literal('unacknowledged'),
        Type.Literal('acknowledged'),
        Type.Literal('resolved'),
      ]),
      { maxItems: DELEGATION_CONFLICT_STATUSES.length, uniqueItems: true },
    ),
  ),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: SESSION_QUERY_DISCOVERY_LIMIT })),
  cursor: Type.Optional(Type.String()),
})
