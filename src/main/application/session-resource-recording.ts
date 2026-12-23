import type { SessionId } from '@shared/types/brand'
import type { RecordSessionChangeRequestInput } from '@shared/types/session-resource'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { createLogger } from '../logger'
import { LinkedChangeRequestRepository } from '../ports/linked-change-request-repository'
import { SessionRepository } from '../ports/session-repository'
import { SessionResourceRepository } from '../ports/session-resource-repository'
import { withSessionResourceInvalidation } from './session-resource-invalidation'
import { sha256 } from '../adapters/platform/hashing'
import { linkChangeRequest } from './linked-change-requests'

const logger = createLogger('session-resource-recording')

const SHORT_COMMIT_HASH_LENGTH = 12

export interface SessionOutputOccurrenceContext {
  readonly nodeId: string | null
  readonly branchId: string | null
  readonly createdAt: number
  readonly updatedAt?: number
}

interface RecordedCommit {
  readonly commitHash: string
  readonly summary: string
}

export function resolveSessionOutputOccurrenceContext(sessionId: SessionId) {
  return SessionRepository.pipe(
    Effect.flatMap((sessions) => sessions.getWorkspace(sessionId)),
    Effect.map((workspace) => {
      const createdAt = Date.now()
      return {
        nodeId: workspace?.activeNodeId ? String(workspace.activeNodeId) : null,
        branchId: workspace?.activeBranchId ? String(workspace.activeBranchId) : null,
        createdAt,
        updatedAt: createdAt,
      }
    }),
  )
}

function stableChangeRequestOccurrenceId(sessionId: SessionId, url: string) {
  const digest = sha256(url, 'hex')
  return `created:change-request:${sessionId}:${digest}`
}

/**
 * A created change request is also a Linked change request with the `composer` source. Only the
 * Session Host holds the links; elsewhere (a process without the repository) the Output alone is
 * recorded. A link that cannot be written never fails the Output, which is what the person sees.
 */
function linkCreatedChangeRequest(sessionId: SessionId, input: RecordSessionChangeRequestInput) {
  return Effect.gen(function* () {
    const links = yield* Effect.serviceOption(LinkedChangeRequestRepository)
    if (Option.isNone(links)) return
    const result = yield* linkChangeRequest(sessionId, { url: input.url }, 'composer', {
      title: input.title,
    }).pipe(Effect.provideService(LinkedChangeRequestRepository, links.value), Effect.result)
    if (result._tag === 'Failure') {
      logger.warn('Could not link a created change request to its Session', {
        sessionId,
        error: String(result.failure),
      })
      return
    }
    if (result.success.status !== 'refused') return
    logger.info('Did not link a created change request to its Session', {
      sessionId,
      reason: result.success.reason,
    })
  })
}

export function recordSessionChangeRequest(
  sessionId: SessionId,
  input: RecordSessionChangeRequestInput,
  occurrenceContext?: SessionOutputOccurrenceContext,
) {
  return recordChangeRequestOutput(sessionId, input, occurrenceContext).pipe(
    Effect.tap(() => linkCreatedChangeRequest(sessionId, input)),
  )
}

function recordChangeRequestOutput(
  sessionId: SessionId,
  input: RecordSessionChangeRequestInput,
  occurrenceContext?: SessionOutputOccurrenceContext,
) {
  return withSessionResourceInvalidation(
    sessionId,
    Effect.gen(function* () {
      const repository = yield* SessionResourceRepository
      const context = occurrenceContext ?? (yield* resolveSessionOutputOccurrenceContext(sessionId))
      const createdAt = context.createdAt
      const updatedAt = context.updatedAt ?? createdAt
      const resourceId = globalThis.crypto.randomUUID()
      return yield* repository.upsert({
        id: resourceId,
        sessionId,
        canonicalKey: `url:${input.url}`,
        kind: 'change-request',
        title: input.title,
        mimeType: null,
        locator: input.url,
        managedPath: null,
        available: true,
        occurrence: {
          id: stableChangeRequestOccurrenceId(sessionId, input.url),
          nodeId: context.nodeId,
          branchId: context.branchId,
          actor: 'user',
          activity: 'created',
          label: null,
          locator: input.url,
          createdAt,
        },
        createdAt,
        updatedAt,
      })
    }),
  )
}

export function recordSessionCommit(
  sessionId: SessionId,
  input: RecordedCommit,
  occurrenceContext?: SessionOutputOccurrenceContext,
) {
  return withSessionResourceInvalidation(
    sessionId,
    Effect.gen(function* () {
      const repository = yield* SessionResourceRepository
      const context = occurrenceContext ?? (yield* resolveSessionOutputOccurrenceContext(sessionId))
      const createdAt = context.createdAt
      const updatedAt = context.updatedAt ?? createdAt
      const resourceId = globalThis.crypto.randomUUID()
      return yield* repository.upsert({
        id: resourceId,
        sessionId,
        canonicalKey: `commit:${input.commitHash}`,
        kind: 'commit',
        title:
          input.summary.trim() || `Commit ${input.commitHash.slice(0, SHORT_COMMIT_HASH_LENGTH)}`,
        mimeType: null,
        locator: null,
        managedPath: null,
        available: true,
        occurrence: {
          id: `created:commit:${sessionId}:${input.commitHash}`,
          nodeId: context.nodeId,
          branchId: context.branchId,
          actor: 'user',
          activity: 'created',
          label: input.commitHash,
          locator: null,
          createdAt,
        },
        createdAt,
        updatedAt,
      })
    }),
  )
}
