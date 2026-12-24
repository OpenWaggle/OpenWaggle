import { match } from '@openwaggle/ts-match'
import {
  changeRequestLinkedSessionKeysSchema,
  linkedChangeRequestTargetSchema,
} from '@shared/schemas/linked-change-request'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_PAGE_CHANNELS,
  type HostUiChangeRequestPageChannel,
} from '@shared/types/host-ui-revision-40'
import type { LinkedChangeRequestTarget } from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { LIVE_CHANGE_REQUEST_PAGE_BACKEND } from './change-request-page-live-backend'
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

function targetArgument(raw: unknown) {
  return decodeSessionOperationArgument(linkedChangeRequestTargetSchema, raw)
}

function write(phase: 'candidate' | 'apply', target: LinkedChangeRequestTarget, raw: unknown) {
  return loadedPullRequestTools('write to a change request', (api) =>
    api.writeChangeRequestFromWindow(target, raw, phase, LIVE_CHANGE_REQUEST_PAGE_BACKEND),
  ).pipe(
    Effect.flatMap((answer) =>
      answer.ok ? Effect.succeed(answer.value) : invalidHostUiInput(answer.invalid),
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
      invalidHostUiInput('This Session Host does not keep review drafts yet.'),
    )
    .with('change-requests:work-on', () =>
      invalidHostUiInput('This Session Host cannot start work on a change request yet.'),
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
