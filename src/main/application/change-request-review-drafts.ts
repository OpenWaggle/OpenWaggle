import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import {
  MAX_REVIEW_DRAFT_COMMENTS,
  MAX_REVIEW_DRAFT_TEXT_LENGTH,
  type ChangeRequestReviewDraft,
  type ChangeRequestReviewDraftComment,
  type ChangeRequestReviewDraftCommentInput,
  type ChangeRequestReviewDraftRefusal,
} from '@shared/types/change-request-review-draft'
import {
  answeredByGitHub,
  linkedChangeRequestKey,
  parseChangeRequestUrl,
} from '@shared/utils/change-request-url'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import {
  ChangeRequestReviewDraftRepository,
  type ReviewDraftRequest,
  type StoredReviewDraft,
  type StoredReviewDraftComment,
} from '../ports/change-request-review-draft-repository'

/*
 * Review drafts the Host keeps until they are submitted (issue #702 story 41, ADR 0108). Every read
 * and write names the head commit the window shows, so each comment written on another head reads
 * as outdated. An outdated comment is never dropped: the person decides what to do with it.
 */

/** A write's answer: the draft as it is now (null once it holds nothing), or why it was refused. */
export type ReviewDraftWriteResult<
  Draft extends ChangeRequestReviewDraft | null = ChangeRequestReviewDraft | null,
> =
  | { readonly status: 'saved'; readonly draft: Draft }
  | {
      readonly status: 'refused'
      readonly reason: ChangeRequestReviewDraftRefusal
      readonly message: string
    }

/** The most requests with a draft; a new one drops the draft touched longest ago. */
const MAX_REVIEW_DRAFTS = 500

const REFUSAL_MESSAGES: Readonly<Record<ChangeRequestReviewDraftRefusal, string>> = {
  'unsupported-request':
    'OpenWaggle cannot keep a review draft for this request because it cannot read its address.',
  'too-long': `A review's text and each line comment can hold up to ${MAX_REVIEW_DRAFT_TEXT_LENGTH.toLocaleString('en-US')} characters. Shorten it and save again.`,
  'empty-comment': 'A line comment needs some text. Write it, or delete the comment.',
  'unknown-comment':
    'This comment is no longer in the draft. It was deleted, or the review was submitted, in another window.',
  'too-many-comments': `A review draft can hold up to ${String(MAX_REVIEW_DRAFT_COMMENTS)} line comments. Submit the review or delete a comment first.`,
}

function refused(reason: ChangeRequestReviewDraftRefusal) {
  return { status: 'refused', reason, message: REFUSAL_MESSAGES[reason] } as const
}

const CANONICAL_PATHS: Readonly<Record<ChangeRequestTarget['repository']['provider'], string>> = {
  github: 'pull',
  gitlab: '-/merge_requests',
}

/** The request a draft belongs to, keyed as a window keys its reads; null for an odd address. */
export function draftRequestOf(target: ChangeRequestTarget) {
  const { provider, host, owner, repository } = target.repository
  const raw = `https://${host}/${owner}/${repository}/${CANONICAL_PATHS[provider]}/${String(target.number)}`
  const identity = parseChangeRequestUrl(raw, answeredByGitHub)
  if (identity === null) return null
  const request: ReviewDraftRequest = {
    key: linkedChangeRequestKey(identity),
    repository: target.repository,
    number: target.number,
  }
  return request
}

function commentOf(stored: StoredReviewDraftComment, currentHead: string | null) {
  const { startLine, ...rest } = stored
  const comment: ChangeRequestReviewDraftComment = {
    ...rest,
    ...(startLine === null ? {} : { startLine }),
    outdated: currentHead !== null && currentHead !== stored.headCommit,
  }
  return comment
}

function draftOf(stored: StoredReviewDraft, currentHead: string | null) {
  const comments = stored.comments.map((comment) => commentOf(comment, currentHead))
  const draft: ChangeRequestReviewDraft = {
    key: stored.key,
    body: stored.body,
    comments,
    updatedAt: stored.updatedAt,
    outdated: comments.some((comment) => comment.outdated),
  }
  return draft
}

function nullableDraftOf(stored: StoredReviewDraft | null, currentHead: string | null) {
  return stored === null ? null : draftOf(stored, currentHead)
}

function isTooLong(text: string) {
  return text.length > MAX_REVIEW_DRAFT_TEXT_LENGTH
}

/** The request's draft as read against `currentHead`, or null when it has none. */
export function readReviewDraft(target: ChangeRequestTarget, currentHead: string | null) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return null
    const repository = yield* ChangeRequestReviewDraftRepository
    return nullableDraftOf(yield* repository.read(request.key), currentHead)
  })
}

function commentRefusal(input: ChangeRequestReviewDraftCommentInput) {
  if (isTooLong(input.body)) return 'too-long'
  return input.body.trim().length === 0 ? 'empty-comment' : null
}

/** Adds a line comment (no `id`, the Host makes one) or replaces the comment `id` names. */
export function saveReviewDraftComment(
  target: ChangeRequestTarget,
  input: ChangeRequestReviewDraftCommentInput,
  currentHead: string | null,
) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return refused('unsupported-request')
    const refusal = commentRefusal(input)
    if (refusal !== null) return refused(refusal)
    const repository = yield* ChangeRequestReviewDraftRepository
    const outcome = yield* repository.saveComment({
      request,
      id: input.id ?? globalThis.crypto.randomUUID(),
      replace: input.id !== undefined,
      path: input.path,
      line: input.line,
      side: input.side,
      startLine: input.startLine ?? null,
      body: input.body,
      headCommit: input.headCommit,
      now: yield* Clock.currentTimeMillis,
      maxComments: MAX_REVIEW_DRAFT_COMMENTS,
      maxDrafts: MAX_REVIEW_DRAFTS,
    })
    if (outcome.status !== 'saved') return refused(outcome.status)
    const saved: ReviewDraftWriteResult<ChangeRequestReviewDraft> = {
      status: 'saved',
      draft: draftOf(outcome.draft, currentHead),
    }
    return saved
  })
}

function saved(draft: ChangeRequestReviewDraft | null) {
  const result: ReviewDraftWriteResult = { status: 'saved', draft }
  return result
}

/** Deletes a line comment; a comment the draft no longer holds is already deleted. */
export function deleteReviewDraftComment(
  target: ChangeRequestTarget,
  id: string,
  currentHead: string | null,
) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return refused('unsupported-request')
    const repository = yield* ChangeRequestReviewDraftRepository
    const stored = yield* repository.deleteComment({
      key: request.key,
      id,
      now: yield* Clock.currentTimeMillis,
    })
    return saved(nullableDraftOf(stored, currentHead))
  })
}

/** Sets the review's body. An empty body on a draft with no comments deletes the draft. */
export function setReviewDraftBody(
  target: ChangeRequestTarget,
  body: string,
  currentHead: string | null,
) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return refused('unsupported-request')
    if (isTooLong(body)) return refused('too-long')
    const repository = yield* ChangeRequestReviewDraftRepository
    const stored = yield* repository.setBody({
      request,
      body,
      now: yield* Clock.currentTimeMillis,
      maxDrafts: MAX_REVIEW_DRAFTS,
    })
    return saved(nullableDraftOf(stored, currentHead))
  })
}

/** Deletes the request's draft and its comments, as submitting the review does. */
export function clearReviewDraft(target: ChangeRequestTarget) {
  return Effect.gen(function* () {
    const request = draftRequestOf(target)
    if (request === null) return
    const repository = yield* ChangeRequestReviewDraftRepository
    yield* repository.clear(request.key)
  })
}
