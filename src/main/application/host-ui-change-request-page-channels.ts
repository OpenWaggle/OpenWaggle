import { match } from '@openwaggle/ts-match'
import {
  changeRequestLinkedSessionKeysSchema,
  linkedChangeRequestTargetSchema,
} from '@shared/schemas/linked-change-request'
import { changeRequestReviewDraftOperationSchema } from '@shared/schemas/change-request-review-draft'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS,
  type HostUiChangeRequestPageChannel,
} from '@shared/types/host-ui-revision-40'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { lazyModule } from '../utils/lazy-module'
import { LIVE_CHANGE_REQUEST_PAGE_BACKEND } from './change-request-page-live-backend'
import { draftTargetOf, runReviewDraftOperation } from './change-request-review-draft-operation'
import { clearReviewDraft } from './change-request-review-drafts'
import { listChangeRequestLinkedSessions } from './change-request-linked-sessions'
import { loadedPullRequestTools } from './host-ui-change-request-page-dispatch'
import {
  invalidHostUiInput,
  requireHostUiArgCount,
  TWO_ARGUMENTS,
} from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'

/*
 * The Pull requests page's writes, review drafts, "Work on this" and the Sessions linked to its
 * rows (ADR 0108). The writes are decoded and applied in the pull request tools' module, which
 * loads on the first call.
 */

export function isHostUiChangeRequestPageChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiChangeRequestPageChannel {
  return HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS.some((candidate) => candidate === channel)
}

/** Set by the build (`main-lazy-module-define.ts`): true in the standalone commands' bundle. */
declare const __OW_STANDALONE_COMMANDS__: boolean | undefined

/**
 * Work on this creates a Session through the Local Session dispatcher. A standalone command never
 * serves a window, so its bundle (`cli-main.js`) leaves the flow and that dispatcher's Host UI
 * graph out, about 430 KB; the Host's bundles load it on first use.
 */
const loadWorkOn = lazyModule(() =>
  typeof __OW_STANDALONE_COMMANDS__ !== 'undefined' && __OW_STANDALONE_COMMANDS__
    ? Promise.reject(new Error('A standalone command does not start work on a change request.'))
    : import('./change-request-work-on'),
)

function targetArgument(raw: unknown) {
  return decodeSessionOperationArgument(linkedChangeRequestTargetSchema, raw)
}

function isReviewSubmission(raw: unknown) {
  return (
    typeof raw === 'object' && raw !== null && 'action' in raw && raw.action === 'submit-review'
  )
}

/** A submitted review's draft is done with; a draft whose request has no key has none. */
function clearSubmittedDraft(target: LinkedChangeRequestTarget) {
  return draftTargetOf(target).pipe(
    Effect.flatMap((request) => (request === null ? Effect.void : clearReviewDraft(request))),
    // The review is submitted either way; a draft left behind is the person's to clear.
    Effect.catch(() => Effect.void),
  )
}

function write(phase: 'candidate' | 'apply', target: LinkedChangeRequestTarget, raw: unknown) {
  return loadedPullRequestTools('write to a change request', (api) =>
    api.writeChangeRequestFromWindow(target, raw, phase, LIVE_CHANGE_REQUEST_PAGE_BACKEND),
  ).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : invalidHostUiInput(answer.invalid),
    ),
    Effect.tap((answer) =>
      phase === 'apply' && answer.status === 'done' && isReviewSubmission(raw)
        ? clearSubmittedDraft(target)
        : Effect.void,
    ),
  )
}

export function dispatchHostUiChangeRequestPageOperation(
  channel: HostUiChangeRequestPageChannel,
  args: readonly unknown[],
) {
  return match(channel)
    .with('change-requests:write-candidate', 'change-requests:write-confirmed', (named) =>
      requireHostUiArgCount(args, TWO_ARGUMENTS).pipe(
        Effect.andThen(targetArgument(args[0])),
        Effect.flatMap((target) =>
          write(
            named === 'change-requests:write-candidate' ? 'candidate' : 'apply',
            target,
            args[1],
          ),
        ),
      ),
    )
    .with('change-requests:review-draft', () =>
      requireHostUiArgCount(args, TWO_ARGUMENTS).pipe(
        Effect.andThen(
          Effect.all({
            target: targetArgument(args[0]),
            operation: decodeSessionOperationArgument(
              changeRequestReviewDraftOperationSchema,
              args[1],
            ),
          }),
        ),
        Effect.flatMap(({ target, operation }) => runReviewDraftOperation(target, operation)),
      ),
    )
    .with('change-requests:work-on', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(targetArgument(args[0])),
        Effect.flatMap((target) =>
          Effect.promise(loadWorkOn).pipe(
            Effect.flatMap((module) => module.workOnChangeRequest(target.url)),
          ),
        ),
      ),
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
