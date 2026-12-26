import type { SessionId } from '@shared/types/brand'
import type {
  ChangeRequestMergeMethod,
  SourceControlProviderId,
} from '@shared/types/change-request'
import type {
  ChangeRequestDetailsResult,
  ChangeRequestMergeCandidateResult,
  MergeChangeRequestPayload,
  MergeChangeRequestResult,
  SourceControlFailure,
  VcsChangeRequestDetails,
} from '@shared/types/git'
import {
  type ChangeRequestOutcome,
  toSourceControlFailure,
} from '@shared/types/change-request-driver'
import type { ChangeRequestDetail } from '@shared/types/change-request-hosted'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import * as Effect from 'effect/Effect'
import { GIT_LOCAL_MUTATION_WAIT_LIMIT_MS } from '../git/git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from '../git/mutation-lock'
import { changeRequestService } from './change-request-service-runtime'
import {
  type BoundRequest,
  isFailure,
  SESSION_CHANGE_REQUEST_MISMATCH,
  serviceDetails,
  sessionOwnedChangeRequestUrls,
  sessionRequestContext,
  verifiedDetails,
} from './session-change-requests'

/**
 * What the person reads when the head moved after they reviewed it, before or during a merge: the
 * Pull requests page's sentence (change-request-page-writes.ts), in the provider's noun.
 */
function headMovedMessage(provider: SourceControlProviderId) {
  const noun = getChangeRequestTerminology(provider).singular
  return `New commits arrived, so this ${noun} was not merged. Look at them, then merge again.`
}

type MergeRefusal =
  | { readonly code: 'head-moved'; readonly message: string }
  | { readonly code: 'rejected'; readonly message: string }

function refusal(code: MergeRefusal['code'], message: string) {
  const value: MergeRefusal = { code, message }
  return value
}

/**
 * Why a merge of `method` pinned to `expectedHeadCommit` cannot go ahead on the request as just
 * read, or null: the Session's merge (#736) and the Pull requests page's merge ask the same
 * question with the same words. The main bundle hands it to the pull request tools' module
 * (pull-request-tools-module-peers-live.ts).
 */
export function mergeRefusal(
  request: Pick<VcsChangeRequestDetails, 'headCommit' | 'merge'>,
  method: ChangeRequestMergeMethod,
  expectedHeadCommit: string,
  provider: SourceControlProviderId,
) {
  if (request.headCommit !== expectedHeadCommit) {
    return refusal('head-moved', headMovedMessage(provider))
  }
  if (!request.merge.allowed) {
    return refusal('rejected', request.merge.reason ?? 'The provider currently blocks this merge.')
  }
  if (!request.merge.methods.includes(method)) {
    return refusal('rejected', `The provider does not support the selected ${method} merge method.`)
  }
  return null
}

function invalidMerge(message: string) {
  const failure: SourceControlFailure = { ok: false, code: 'invalid-target', message }
  return failure
}

function validateMergeCandidate(
  bound: BoundRequest,
  result: ChangeRequestDetailsResult,
  payload: MergeChangeRequestPayload,
) {
  const verified = verifiedDetails(bound, result)
  if (!verified.ok) return verified
  const refusal = mergeRefusal(
    verified.changeRequest,
    payload.method,
    payload.expectedHeadCommit,
    bound.binding.info.id,
  )
  if (refusal) {
    return invalidMerge(refusal.message) satisfies VcsChangeRequestDetails | SourceControlFailure
  }
  return verified.changeRequest
}

/**
 * The request as the person confirmed it, now merged: what a merge answers when the host applied
 * it but the read after it failed. The merge happened, so the person must not read a failure.
 */
function mergedCandidate(candidate: VcsChangeRequestDetails) {
  const merged: ChangeRequestDetailsResult = {
    ok: true,
    changeRequest: {
      ...candidate,
      state: 'merged',
      merge: { allowed: false, reason: null, methods: [] },
    },
  }
  return merged
}

/**
 * A merge's answer in the CLI-era shape. A head that moved between the person's confirmation and
 * the merge is refused as before it; an answer without the request reads it again.
 */
async function mergeResult(
  bound: BoundRequest,
  workingPath: string,
  candidate: VcsChangeRequestDetails,
  outcome: ChangeRequestOutcome<ChangeRequestDetail | null>,
) {
  if (!outcome.ok) {
    if (outcome.code === 'head-moved') return invalidMerge(headMovedMessage(bound.binding.info.id))
    const failure: ChangeRequestDetailsResult = toSourceControlFailure(outcome)
    return failure
  }
  if (outcome.value === null) {
    const reread = (await serviceDetails(bound, workingPath)).result
    return reread.ok ? reread : mergedCandidate(candidate)
  }
  const result: ChangeRequestDetailsResult = { ok: true, changeRequest: outcome.value }
  return result
}

function isDetailsFailure(
  candidate: VcsChangeRequestDetails | SourceControlFailure,
): candidate is SourceControlFailure {
  return 'ok' in candidate && !candidate.ok
}

/** Validate an owned, mergeable request with the expected head before the window confirms it. */
function validatedMergeContext(
  sessionId: SessionId,
  workingPath: string,
  payload: MergeChangeRequestPayload,
) {
  return Effect.gen(function* () {
    const context = yield* sessionRequestContext(sessionId, workingPath, payload.url)
    if (isFailure(context)) return context
    const ownership = yield* sessionOwnedChangeRequestUrls(
      sessionId,
      workingPath,
      context,
      context.bound.identity.url,
    )
    if (!ownership.urls.has(context.bound.identity.url)) return SESSION_CHANGE_REQUEST_MISMATCH
    const details = yield* Effect.promise(() =>
      serviceDetails(context.bound, workingPath, { preparesWrite: true }),
    )
    const candidate = validateMergeCandidate(context.bound, details.result, payload)
    if (isDetailsFailure(candidate)) return candidate
    return { bound: context.bound, candidate, account: details.account }
  })
}

export function sessionChangeRequestMergeCandidate(
  sessionId: SessionId,
  workingPath: string,
  payload: MergeChangeRequestPayload,
) {
  return Effect.gen(function* () {
    const validated = yield* validatedMergeContext(sessionId, workingPath, payload)
    if ('ok' in validated) return validated
    return {
      ok: true,
      candidate: {
        provider: validated.bound.binding.info.id,
        account: validated.account,
        title: validated.candidate.title,
        headRef: validated.candidate.headRef,
        baseRef: validated.candidate.baseRef,
      },
    } satisfies ChangeRequestMergeCandidateResult
  })
}

/**
 * Revalidate everything after confirmation, then merge against the exact head commit. Runs to the
 * end even when the desktop app that asked goes away: an interrupted merge would release the lock
 * while the provider's merge still runs (ADR 0079).
 */
export function mergeConfirmedSessionChangeRequest(
  sessionId: SessionId,
  workingPath: string,
  payload: MergeChangeRequestPayload,
) {
  return withGitMutationLock(
    workingPath,
    Effect.gen(function* () {
      const validated = yield* validatedMergeContext(sessionId, workingPath, payload)
      if ('ok' in validated) return validated
      const { bound } = validated
      const outcome = yield* Effect.promise(() =>
        changeRequestService().runAction(
          {
            repository: bound.binding.repository,
            number: Number(bound.identity.reference),
            workingPath,
          },
          {
            action: 'merge',
            method: payload.method,
            expectedHeadCommit: payload.expectedHeadCommit,
          },
        ),
      )
      const merged = yield* Effect.promise(() =>
        mergeResult(bound, workingPath, validated.candidate, outcome),
      )
      const verified = verifiedDetails(bound, merged)
      return verified satisfies MergeChangeRequestResult
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}
