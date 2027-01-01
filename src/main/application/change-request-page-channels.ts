import { match } from '@openwaggle/ts-match'
import { changeRequestLinkedSessionKeysSchema } from '@shared/schemas/change-request-page'
import { changeRequestReviewDraftOperationSchema } from '@shared/schemas/change-request-review-draft'
import { linkedChangeRequestTargetSchema } from '@shared/schemas/linked-change-request'
import { repositoryCloneOperationSchema } from '@shared/schemas/repository-clone'
import { repositoryPublishHostOperationSchema } from '@shared/schemas/repository-publish'
import type { HostUiChangeRequestPageChannel } from '@shared/types/host-ui-revision-41'
import type { HostUiRepositoryCloneChannel } from '@shared/types/host-ui-revision-43'
import type { HostUiRepositoryPublishChannel } from '@shared/types/host-ui-revision-46'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Clock from 'effect/Clock'
import * as Effect from 'effect/Effect'
import type { PullRequestToolBackend } from '../adapters/pi/pull-request-tools/pull-request-tool-context'
import {
  type ChangeRequestWindowAnswer,
  listChangeRequestsFromWindow,
  readChangeRequestFromWindow,
  readReviewFigureFromWindow,
  writeChangeRequestFromWindow,
} from '../services/source-control/change-request-page-api'
import { createLogger } from '../logger'
import type {
  ChangeRequestPageBackend,
  ChangeRequestPageHost,
} from '../services/source-control/change-request-page-backend'
import { listChangeRequestLinkedSessions } from './change-request-linked-sessions'
import { runRepositoryCloneOperation } from './change-request-clone-and-work-on'
import { type PublishPushBranch, runRepositoryPublishOperation } from './repository-publish'
import { liveChangeRequestPageBackend } from './change-request-page-live-backend'
import {
  outdatedCommentRefusalOf,
  removeSubmittedReviewOf,
  runReviewDraftOperation,
} from './change-request-review-draft-operation'
import { submittedReviewOf } from './change-request-review-draft-submitted'
import { workOnChangeRequest } from './change-request-work-on'
import {
  invalidHostUiInput,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

const logger = createLogger('change-request-page-channels')

/*
 * The Pull requests page's channels past their routing (issue #702, ADR 0108): the list, the
 * figure, a read by URL, the writes, the review drafts, Work on this and the Sessions linked to the
 * rows. They load with the pull request tools' module on the first call; the main bundle holds
 * only the routing (host-ui-change-request-page-channels.ts). Each decodes its window arguments
 * here, and a refused argument is the Host's usual refusal.
 */

/** The page's reads, which the Host routes with the Linked change requests' channels. */
export type ChangeRequestPageReadChannel =
  | 'change-requests:list'
  | 'change-requests:figure'
  | 'change-request:read'

function targetArgument(raw: unknown) {
  return decodeSessionOperationArgument(linkedChangeRequestTargetSchema, raw)
}

/** Starts `read` only when the Effect runs, so a call refused before it reads nothing. */
function answered<T>(read: () => Promise<ChangeRequestWindowAnswer<T>>) {
  return Effect.promise(read).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : invalidHostUiInput(answer.invalid),
    ),
  )
}

/** The review is submitted either way: a draft left behind is logged and the person's to clear. */
function removeSubmitted(target: LinkedChangeRequestTarget, raw: unknown, startedAt: number) {
  const review = submittedReviewOf(raw)
  if (review === null) return Effect.void
  return removeSubmittedReviewOf(target, review, startedAt).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('A submitted review stayed in its draft', {
          url: target.url,
          operation: error.operation,
          cause: String(error.cause),
        })
      }),
    ),
  )
}

/**
 * A review that sends a line comment written on another commit than its pinned head is refused
 * before anything is sent. A draft store that cannot be read refuses nothing (logged).
 */
function outdatedReviewRefusal(target: LinkedChangeRequestTarget, raw: unknown) {
  const review = submittedReviewOf(raw)
  if (review === null) return Effect.succeed(null)
  return outdatedCommentRefusalOf(target, review).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('Could not read a review draft before its submit', {
          url: target.url,
          operation: error.operation,
          cause: String(error.cause),
        })
        return null
      }),
    ),
  )
}

function write(
  phase: 'candidate' | 'apply',
  target: LinkedChangeRequestTarget,
  raw: unknown,
  backend: ChangeRequestPageBackend,
) {
  return Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis
    const refusal = yield* outdatedReviewRefusal(target, raw)
    if (refusal !== null) return refusal
    const answer = yield* answered(() => writeChangeRequestFromWindow(target, raw, phase, backend))
    if (phase === 'apply' && answer.status === 'done') {
      yield* removeSubmitted(target, raw, startedAt)
    }
    return answer
  })
}

/** A read's target, its section and its optional read options. */
const THREE_ARGUMENTS = 3

function withTarget<A, E, R>(
  args: readonly unknown[],
  count: number,
  maximum: number,
  run: (target: LinkedChangeRequestTarget) => Effect.Effect<A, E, R>,
) {
  return requireHostUiArgCount(args, count, maximum).pipe(
    Effect.andThen(targetArgument(args[0])),
    Effect.flatMap(run),
  )
}

/**
 * Runs one of the page's reads over the service the pull request tools use, with the connected
 * hosts the routing read for this call when it read them.
 */
export function runChangeRequestPageRead(
  channel: ChangeRequestPageReadChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
  hosts: readonly ChangeRequestPageHost[] | null = null,
) {
  const backend = liveChangeRequestPageBackend(tools, hosts)
  return match(channel)
    .with('change-requests:list', () =>
      requireHostUiArgCount(args, 1, TWO_ARGUMENTS).pipe(
        Effect.andThen(answered(() => listChangeRequestsFromWindow(args[0], backend, args[1]))),
      ),
    )
    .with('change-requests:figure', () =>
      requireHostUiArgCount(args, 0, 1).pipe(
        Effect.andThen(answered(() => readReviewFigureFromWindow(backend, args[0]))),
      ),
    )
    .with('change-request:read', () =>
      withTarget(args, TWO_ARGUMENTS, THREE_ARGUMENTS, (target) => {
        const [, section, options] = args
        return answered(() => readChangeRequestFromWindow(target, section, backend, options))
      }),
    )
    .exhaustive()
}

/** Runs one of the page's other channels over the service the pull request tools use. */
export function runChangeRequestPageChannel(
  channel:
    | HostUiChangeRequestPageChannel
    | HostUiRepositoryCloneChannel
    | HostUiRepositoryPublishChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
  pushBranch?: PublishPushBranch,
) {
  const backend = liveChangeRequestPageBackend(tools)
  return match(channel)
    .with('change-requests:write-candidate', 'change-requests:write-confirmed', (named) =>
      withTarget(args, TWO_ARGUMENTS, TWO_ARGUMENTS, (target) =>
        write(
          named === 'change-requests:write-candidate' ? 'candidate' : 'apply',
          target,
          args[1],
          backend,
        ),
      ),
    )
    .with('change-requests:review-draft', () =>
      withTarget(args, TWO_ARGUMENTS, TWO_ARGUMENTS, (target) =>
        decodeSessionOperationArgument(changeRequestReviewDraftOperationSchema, args[1]).pipe(
          Effect.flatMap((operation) => runReviewDraftOperation(target, operation)),
        ),
      ),
    )
    .with('change-requests:work-on', () =>
      withTarget(args, 1, 1, (target) => workOnChangeRequest(target.url, backend)),
    )
    .with('change-requests:linked-sessions', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(
          decodeSessionOperationArgument(changeRequestLinkedSessionKeysSchema, args[0]),
        ),
        Effect.flatMap(listChangeRequestLinkedSessions),
      ),
    )
    .with('change-requests:repository-clone', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(repositoryCloneOperationSchema, args[0])),
        Effect.flatMap((operation) => runRepositoryCloneOperation(operation, backend)),
      ),
    )
    .with('source-control:repository-publish', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(
          decodeSessionOperationArgument(repositoryPublishHostOperationSchema, args[0]),
        ),
        Effect.flatMap((operation) =>
          runRepositoryPublishOperation(operation, backend, undefined, pushBranch),
        ),
      ),
    )
    .exhaustive()
}
