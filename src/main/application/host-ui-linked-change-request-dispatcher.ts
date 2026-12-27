import { match } from '@openwaggle/ts-match'
import { changeRequestWatchUntilSchema } from '@shared/schemas/change-request-watch'
import {
  linkedChangeRequestSummarySessionIdsSchema,
  linkedChangeRequestTargetSchema,
} from '@shared/schemas/linked-change-request'
import { sessionResourceSessionIdSchema } from '@shared/schemas/session-resource'
import { SessionId } from '@shared/types/brand'
import {
  HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
  HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
  HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
} from '@shared/types/host-ui-revision-40'
import {
  HOST_UI_REVISION_41_CHANGE_REQUEST_READ_CHANNELS,
  type HostUiLinkedChangeRequestChannel,
} from '@shared/types/host-ui-revision-41'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import type {
  ChangeRequestSectionName,
  ChangeRequestSectionRead,
  LinkedChangeRequestTarget,
} from '@shared/types/linked-change-request'
import * as Effect from 'effect/Effect'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { startChangeRequestWatch, stopChangeRequestWatch } from './change-request-watch'
import {
  dispatchChangeRequestPageRead,
  loadChangeRequestPageModule,
} from './host-ui-change-request-page-channels'
import { LIVE_PULL_REQUEST_TOOL_BACKEND } from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import {
  refreshListedLinkedChangeRequests,
  refreshUnreadLinkedChangeRequests,
} from './linked-change-request-refresh'
import { requireHostUiArgCount, TWO_ARGUMENTS } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import {
  linkChangeRequest,
  listLinkedChangeRequestSummaries,
  listSessionLinkedChangeRequests,
  unlinkChangeRequest,
} from './linked-change-requests'

const THREE_ARGUMENTS = 3

const logger = createLogger('linked-change-requests')

/** Every section `change-request:read` names, to answer a section the module could not read. */
const SECTION_NAMES = [
  'checks',
  'conversation',
  'detail',
  'files',
  'patch',
  'commits',
  'check-log',
  'viewed-files',
  'reviewer-candidates',
  'label-candidates',
  'image',
] as const satisfies readonly ChangeRequestSectionName[]

function requestedSection(raw: unknown) {
  const name = typeof raw === 'object' && raw !== null && 'section' in raw ? raw.section : raw
  return SECTION_NAMES.find((section) => section === name) ?? 'detail'
}

/**
 * What a window's read of one request's section by its URL answers when the pull request tools'
 * module, which decodes the section and reads it (change-request-page-channels.ts), cannot load:
 * what the service answers then, with the cause logged.
 */
function unreadableSection(target: LinkedChangeRequestTarget, rawSection: unknown, cause: unknown) {
  const section = requestedSection(rawSection)
  logger.warn("Failed to read a change request's section for a window", {
    url: target.url,
    section,
    error: cause instanceof Error ? cause.message : String(cause),
  })
  const value: ChangeRequestSectionRead = {
    section,
    outcome: { ok: false, code: 'unknown', message: GITHUB_CHANGE_REQUESTS_UNAVAILABLE },
  }
  return value
}

export function isHostUiLinkedChangeRequestChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiLinkedChangeRequestChannel {
  return [
    ...HOST_UI_REVISION_40_LINKED_CHANGE_REQUEST_CHANNELS,
    ...HOST_UI_REVISION_40_CHANGE_REQUEST_WATCH_CHANNELS,
    ...HOST_UI_REVISION_40_CHANGE_REQUEST_READ_CHANNELS,
    ...HOST_UI_REVISION_41_CHANGE_REQUEST_READ_CHANNELS,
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
        // After the list answers, a link never read or gone stale is read in the background.
        Effect.tap((links) => Effect.sync(() => refreshListedLinkedChangeRequests(links))),
      ),
    )
    .with('linked-change-requests:summaries', () =>
      requireHostUiArgCount(args, 0, 1).pipe(
        Effect.andThen(
          args[0] === undefined
            ? Effect.succeed(null)
            : decodeSessionOperationArgument(linkedChangeRequestSummarySessionIdsSchema, args[0]),
        ),
        Effect.flatMap((ids) =>
          listLinkedChangeRequestSummaries(
            ids?.map(SessionId) ?? null,
            refreshUnreadLinkedChangeRequests,
          ),
        ),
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
      // The target, the section and the optional read options (`fresh`).
      requireHostUiArgCount(args, TWO_ARGUMENTS, THREE_ARGUMENTS).pipe(
        Effect.andThen(decodeSessionOperationArgument(linkedChangeRequestTargetSchema, args[0])),
        Effect.flatMap((target) =>
          Effect.gen(function* () {
            const { api, cause } = yield* loadChangeRequestPageModule
            if (api === null) return unreadableSection(target, args[1], cause)
            return yield* api.runChangeRequestPageRead(
              'change-request:read',
              args,
              LIVE_PULL_REQUEST_TOOL_BACKEND,
            )
          }),
        ),
      ),
    )
    .with('change-requests:list', 'change-requests:figure', (named) =>
      dispatchChangeRequestPageRead(named, args),
    )
    .exhaustive()
}
