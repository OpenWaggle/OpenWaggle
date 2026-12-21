import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationCommand,
} from '@shared/types/session-control'
import type { SessionsToolParameters } from './sessions-tool-parameters'
import type { SessionsToolSource } from './sessions-tool-payload'

export type SessionsToolCollaborationParameters = Extract<
  SessionsToolParameters,
  {
    action:
      | 'report'
      | 'delegation_submit'
      | 'delegation_state'
      | 'delegation_claim'
      | 'delegation_conflict_acknowledge'
      | 'delegation_dependency'
      | 'delegation_propose_amendment'
      | 'delegation_amend'
      | 'delegation_request_revision'
      | 'delegation_accept'
      | 'delegation_reopen'
      | 'delegation_cancel'
      | 'delegation_verify'
  }
>

const COLLABORATION_ACTIONS = new Set<SessionsToolParameters['action']>([
  'report',
  'delegation_submit',
  'delegation_state',
  'delegation_claim',
  'delegation_conflict_acknowledge',
  'delegation_dependency',
  'delegation_propose_amendment',
  'delegation_amend',
  'delegation_request_revision',
  'delegation_accept',
  'delegation_reopen',
  'delegation_cancel',
  'delegation_verify',
])

export function isSessionsToolCollaborationAction(
  input: SessionsToolParameters,
): input is SessionsToolCollaborationParameters {
  return COLLABORATION_ACTIONS.has(input.action)
}

function reportPayload(
  input: Extract<SessionsToolParameters, { action: 'report' }>,
  source: SessionsToolSource,
) {
  const target =
    input.target.type === 'worker_reference'
      ? { type: 'worker-reference' as const, reference: input.target.reference }
      : input.target
  const payload: LocalSessionCommandPayload = {
    contract: 'session-control-v2',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      idempotencyKey: globalThis.crypto.randomUUID(),
      command: {
        operation: 'report',
        sessionId: source.sessionId,
        sourceRunId: source.runId,
        target,
        input: {
          text: input.text,
          requestReply: input.requestReply ?? false,
          ...(input.wake !== undefined ? { wake: input.wake } : {}),
          ...(input.replyToReportId ? { replyToReportId: input.replyToReportId } : {}),
        },
      },
    },
  }
  return payload
}

type DelegationInput = Exclude<SessionsToolCollaborationParameters, { action: 'report' }>
type ReviewInput = Extract<
  DelegationInput,
  {
    action:
      | 'delegation_request_revision'
      | 'delegation_verify'
      | 'delegation_accept'
      | 'delegation_reopen'
      | 'delegation_cancel'
  }
>

function isReviewInput(input: DelegationInput): input is ReviewInput {
  return [
    'delegation_request_revision',
    'delegation_verify',
    'delegation_accept',
    'delegation_reopen',
    'delegation_cancel',
  ].includes(input.action)
}

function ensureUniqueDependencyIds(
  input: Extract<DelegationInput, { action: 'delegation_propose_amendment' | 'delegation_amend' }>,
) {
  const dependencyIds = input.specification.dependencies.map(
    (dependency) => dependency.delegationId,
  )
  if (new Set(dependencyIds).size !== dependencyIds.length) {
    throw new Error('Delegation dependency IDs must be unique.')
  }
}

function reviewCommand(input: ReviewInput, source: SessionsToolSource) {
  if (input.action === 'delegation_request_revision') {
    const command: SessionControlMutationCommand = {
      operation: 'delegation-request-revision',
      sessionId: source.sessionId,
      delegationId: input.delegationId,
      submissionRevision: input.submissionRevision,
      feedback: input.feedback,
      ...(input.revisedSpecification ? { revisedSpecification: input.revisedSpecification } : {}),
    }
    return command
  }
  if (input.action === 'delegation_verify') {
    const command: SessionControlMutationCommand = {
      operation: 'delegation-verify',
      sessionId: source.sessionId,
      delegationId: input.delegationId,
      submissionRevision: input.submissionRevision,
      outcome: input.outcome,
      summary: input.summary,
      evidence: input.evidence ?? [],
    }
    return command
  }
  if (input.action === 'delegation_accept') {
    const command: SessionControlMutationCommand = {
      operation: 'delegation-accept',
      sessionId: source.sessionId,
      delegationId: input.delegationId,
      submissionRevision: input.submissionRevision,
      ...(input.note ? { note: input.note } : {}),
    }
    return command
  }
  const command: SessionControlMutationCommand = {
    operation: input.action === 'delegation_reopen' ? 'delegation-reopen' : 'delegation-cancel',
    sessionId: source.sessionId,
    delegationId: input.delegationId,
    reason: input.reason,
  }
  return command
}

function delegationPayload(input: DelegationInput, source: SessionsToolSource) {
  if (input.action === 'delegation_propose_amendment' || input.action === 'delegation_amend') {
    ensureUniqueDependencyIds(input)
  }
  const command: SessionControlMutationCommand = isReviewInput(input)
    ? reviewCommand(input, source)
    : input.action === 'delegation_submit'
      ? {
          operation: 'delegation-submit',
          sessionId: source.sessionId,
          delegationId: input.delegationId,
          summary: input.summary,
          evidence: input.evidence ?? [],
        }
      : input.action === 'delegation_state'
        ? {
            operation: 'delegation-state',
            sessionId: source.sessionId,
            delegationId: input.delegationId,
            state: input.state,
            reason: input.reason,
          }
        : input.action === 'delegation_claim'
          ? {
              operation: 'delegation-claim',
              sessionId: source.sessionId,
              delegationId: input.delegationId,
              claims: input.claims,
              reason: input.reason,
            }
          : input.action === 'delegation_conflict_acknowledge'
            ? {
                operation: 'delegation-conflict-acknowledge',
                sessionId: source.sessionId,
                delegationId: input.delegationId,
                conflictId: input.conflictId,
                reason: input.reason,
              }
            : input.action === 'delegation_dependency'
              ? {
                  operation: 'delegation-dependency',
                  sessionId: source.sessionId,
                  delegationId: input.delegationId,
                  action: input.dependencyAction,
                  dependencyDelegationId: input.dependencyDelegationId,
                  requiredState: input.requiredState,
                  reason: input.reason,
                }
              : input.action === 'delegation_propose_amendment'
                ? {
                    operation: 'delegation-propose-amendment',
                    sessionId: source.sessionId,
                    delegationId: input.delegationId,
                    baseSpecificationRevision: input.baseSpecificationRevision,
                    specification: input.specification,
                    reason: input.reason,
                  }
                : {
                    operation: 'delegation-amend',
                    sessionId: source.sessionId,
                    delegationId: input.delegationId,
                    expectedSpecificationRevision: input.expectedSpecificationRevision,
                    specification: input.specification,
                    reason: input.reason,
                    ...(input.proposalId ? { proposalId: input.proposalId } : {}),
                  }
  const payload: LocalSessionCommandPayload = {
    contract: 'session-control-v2',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      idempotencyKey: globalThis.crypto.randomUUID(),
      command,
    },
  }
  return payload
}

export function buildSessionsToolCollaborationPayload(
  input: SessionsToolCollaborationParameters,
  source: SessionsToolSource,
) {
  return input.action === 'report' ? reportPayload(input, source) : delegationPayload(input, source)
}
