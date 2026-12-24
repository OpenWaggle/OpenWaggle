import { match } from '@openwaggle/ts-match'
import { changeRequestLinkedSessionKeysSchema } from '@shared/schemas/change-request-page'
import { changeRequestReviewDraftOperationSchema } from '@shared/schemas/change-request-review-draft'
import { linkedChangeRequestTargetSchema } from '@shared/schemas/linked-change-request'
import type { HostUiChangeRequestPageChannel } from '@shared/types/host-ui-revision-40'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import type { PullRequestToolBackend } from '../adapters/pi/pull-request-tools/pull-request-tool-context'
import {
  type ChangeRequestWindowAnswer,
  listChangeRequestsFromWindow,
  readChangeRequestFromWindow,
  readReviewFigureFromWindow,
  writeChangeRequestFromWindow,
} from '../services/source-control/change-request-page-api'
import type { ChangeRequestPageBackend } from '../services/source-control/change-request-page-backend'
import { listChangeRequestLinkedSessions } from './change-request-linked-sessions'
import { liveChangeRequestPageBackend } from './change-request-page-live-backend'
import {
  clearReviewDraftOf,
  runReviewDraftOperation,
} from './change-request-review-draft-operation'
import { workOnChangeRequest } from './change-request-work-on'
import {
  invalidHostUiInput,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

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

function isReviewSubmission(raw: unknown) {
  return (
    typeof raw === 'object' && raw !== null && 'action' in raw && raw.action === 'submit-review'
  )
}

function write(
  phase: 'candidate' | 'apply',
  target: LinkedChangeRequestTarget,
  raw: unknown,
  backend: ChangeRequestPageBackend,
) {
  return answered(() => writeChangeRequestFromWindow(target, raw, phase, backend)).pipe(
    Effect.tap((answer) =>
      phase === 'apply' && answer.status === 'done' && isReviewSubmission(raw)
        ? // The review is submitted either way; a draft left behind is the person's to clear.
          clearReviewDraftOf(target).pipe(Effect.catch(() => Effect.void))
        : Effect.void,
    ),
  )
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

/** Runs one of the page's reads over the service the pull request tools use. */
export function runChangeRequestPageRead(
  channel: ChangeRequestPageReadChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
) {
  const backend = liveChangeRequestPageBackend(tools)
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
  channel: HostUiChangeRequestPageChannel,
  args: readonly unknown[],
  tools: PullRequestToolBackend,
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
    .exhaustive()
}
