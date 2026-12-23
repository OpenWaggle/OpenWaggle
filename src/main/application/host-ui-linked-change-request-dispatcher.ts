import { match } from '@openwaggle/ts-match'
import { changeRequestWatchUntilSchema } from '@shared/schemas/change-request-watch'
import {
  changeRequestSectionNameSchema,
  linkedChangeRequestSummarySessionIdsSchema,
  linkedChangeRequestTargetSchema,
} from '@shared/schemas/linked-change-request'
import { sessionResourceSessionIdSchema } from '@shared/schemas/session-resource'
import { SessionId } from '@shared/types/brand'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
  HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
  HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
  type HostUiLinkedChangeRequestChannel,
} from '@shared/types/host-ui-revision-40'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import * as Effect from 'effect/Effect'
import { readChangeRequestSectionByUrl } from '../services/source-control/change-request-url-reads'
import { startChangeRequestWatch, stopChangeRequestWatch } from './change-request-watch'
import { requireHostUiArgCount, TWO_ARGUMENTS } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import {
  linkChangeRequest,
  listLinkedChangeRequestSummaries,
  listSessionLinkedChangeRequests,
  unlinkChangeRequest,
} from './linked-change-requests'

const THREE_ARGUMENTS = 3

export function isHostUiLinkedChangeRequestChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiLinkedChangeRequestChannel {
  return [
    ...HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
    ...HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
    ...HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
  ].some((candidate) => candidate === channel)
}

function sessionIdArgument(raw: unknown) {
  return decodeSessionOperationArgument(sessionResourceSessionIdSchema, raw).pipe(
    Effect.map(SessionId),
  )
}

/** The Session and the request a link or unlink names. */
function sessionAndTarget(args: readonly unknown[]) {
  return requireHostUiArgCount(args, TWO_ARGUMENTS).pipe(
    Effect.andThen(
      Effect.all({
        sessionId: sessionIdArgument(args[0]),
        target: decodeSessionOperationArgument(linkedChangeRequestTargetSchema, args[1]),
      }),
    ),
  )
}

/**
 * Linked change requests and their watches (glossary: Linked change request, Change request
 * watch), served where the links live, and a window's reads of one request by its URL.
 */
export function dispatchHostUiLinkedChangeRequestOperation(
  channel: HostUiLinkedChangeRequestChannel,
  args: readonly unknown[],
) {
  return match(channel)
    .with('linked-change-requests:list', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(sessionIdArgument(args[0])),
        Effect.flatMap(listSessionLinkedChangeRequests),
      ),
    )
    .with('linked-change-requests:summaries', () =>
      requireHostUiArgCount(args, 0, 1).pipe(
        Effect.andThen(
          args[0] === undefined
            ? Effect.succeed(null)
            : decodeSessionOperationArgument(linkedChangeRequestSummarySessionIdsSchema, args[0]),
        ),
        Effect.flatMap((ids) => listLinkedChangeRequestSummaries(ids?.map(SessionId) ?? null)),
      ),
    )
    .with('linked-change-requests:link', () =>
      sessionAndTarget(args).pipe(
        Effect.flatMap(({ sessionId, target }) => linkChangeRequest(sessionId, target, 'person')),
      ),
    )
    .with('linked-change-requests:unlink', () =>
      sessionAndTarget(args).pipe(
        Effect.flatMap(({ sessionId, target }) => unlinkChangeRequest(sessionId, target)),
      ),
    )
    .with('change-request-watch:start', () =>
      requireHostUiArgCount(args, THREE_ARGUMENTS).pipe(
        Effect.andThen(
          Effect.all({
            sessionId: sessionIdArgument(args[0]),
            target: decodeSessionOperationArgument(linkedChangeRequestTargetSchema, args[1]),
            until: decodeSessionOperationArgument(changeRequestWatchUntilSchema, args.at(-1)),
          }),
        ),
        Effect.flatMap(({ sessionId, target, until }) =>
          startChangeRequestWatch(sessionId, target, { until, startedBy: 'person' }),
        ),
      ),
    )
    .with('change-request-watch:stop', () =>
      sessionAndTarget(args).pipe(
        Effect.flatMap(({ sessionId, target }) => stopChangeRequestWatch(sessionId, target)),
      ),
    )
    .with('change-request:read', () =>
      requireHostUiArgCount(args, TWO_ARGUMENTS).pipe(
        Effect.andThen(
          Effect.all({
            target: decodeSessionOperationArgument(linkedChangeRequestTargetSchema, args[0]),
            section: decodeSessionOperationArgument(changeRequestSectionNameSchema, args[1]),
          }),
        ),
        Effect.flatMap(({ target, section }) =>
          Effect.promise(() => readChangeRequestSectionByUrl(target, section)),
        ),
      ),
    )
    .exhaustive()
}
