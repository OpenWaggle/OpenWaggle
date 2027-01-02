import { match } from '@openwaggle/ts-match'
import {
  issueLinkedSessionKeysSchema,
  linkedIssueSummarySessionIdsSchema,
  linkedIssueTargetSchema,
} from '@shared/schemas/linked-issue'
import { sessionResourceSessionIdSchema } from '@shared/schemas/session-resource'
import { SessionId } from '@shared/types/brand'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import {
  HOST_UI_REVISION_42_REQUIRED_CHANNELS,
  type HostUiLinkedIssueChannel,
} from '@shared/types/host-ui-revision-42'
import {
  HOST_UI_REVISION_48_ISSUE_WORK_ON_CHANNELS,
  type HostUiIssueWorkOnChannel,
} from '@shared/types/host-ui-revision-48'
import * as Effect from 'effect/Effect'
import { GITHUB_CHANGE_REQUESTS_UNAVAILABLE } from '../adapters/source-control/github-change-requests/github-change-requests-module'
import { createLogger } from '../logger'
import { connectedChangeRequestHosts } from '../services/source-control/source-control-hosts-list'
import { sourceControlSettingsAccess } from '../services/source-control/source-control-runtime'
import { loadChangeRequestPageModule } from './host-ui-change-request-page-channels'
import { requireHostUiArgCount, TWO_ARGUMENTS } from './host-ui-operation-validation'
import { decodeSessionOperationArgument } from './host-ui-session-operation-validation'
import type { IssuePageLazyChannel } from './issue-page-channels'
import { refreshListedLinkedIssues, refreshUnreadLinkedIssues } from './linked-issue-refresh'
import {
  linkIssue,
  listIssueLinkedSessions,
  listLinkedIssueSummaries,
  listSessionLinkedIssues,
  unlinkIssue,
} from './linked-issues'

const logger = createLogger('linked-issues')

/** The linked issue and Issues page channels, and "Work on this" for an issue (revision 48). */
export type HostUiIssueChannel = HostUiLinkedIssueChannel | HostUiIssueWorkOnChannel

export function isHostUiLinkedIssueChannel(
  channel: HostBackedGuiChannel,
): channel is HostUiIssueChannel {
  return (
    HOST_UI_REVISION_42_REQUIRED_CHANNELS.some((candidate) => candidate === channel) ||
    HOST_UI_REVISION_48_ISSUE_WORK_ON_CHANNELS.some((candidate) => candidate === channel)
  )
}

function sessionIdArgument(raw: unknown) {
  return decodeSessionOperationArgument(sessionResourceSessionIdSchema, raw).pipe(
    Effect.map(SessionId),
  )
}

function sessionAndTarget(args: readonly unknown[]) {
  return requireHostUiArgCount(args, TWO_ARGUMENTS).pipe(
    Effect.andThen(
      Effect.all({
        sessionId: sessionIdArgument(args[0]),
        target: decodeSessionOperationArgument(linkedIssueTargetSchema, args[1]),
      }),
    ),
  )
}

function dispatchLazyIssueChannel(channel: IssuePageLazyChannel, args: readonly unknown[]) {
  return Effect.gen(function* () {
    const hosts =
      channel === 'issues:list'
        ? yield* Effect.promise(() =>
            connectedChangeRequestHosts(sourceControlSettingsAccess())
              .then((connected) =>
                connected.map((entry) => ({ tracker: entry.provider, host: entry.host })),
              )
              .catch(() => null),
          )
        : null
    const { api, cause } = yield* loadChangeRequestPageModule
    if (api === null) {
      logger.warn('Failed to load the Issues module for a window', {
        channel,
        error: String(cause),
      })
      return yield* Effect.fail(new Error(GITHUB_CHANGE_REQUESTS_UNAVAILABLE))
    }
    return yield* api.runIssuePageChannel(channel, args, hosts)
  })
}

export function dispatchHostUiLinkedIssueOperation(
  channel: HostUiIssueChannel,
  args: readonly unknown[],
) {
  return match(channel)
    .with('linked-issues:list', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(sessionIdArgument(args[0])),
        Effect.flatMap(listSessionLinkedIssues),
        Effect.tap((links) => Effect.sync(() => refreshListedLinkedIssues(links))),
      ),
    )
    .with('linked-issues:summaries', () =>
      requireHostUiArgCount(args, 0, 1).pipe(
        Effect.andThen(
          args[0] === undefined
            ? Effect.succeed(null)
            : decodeSessionOperationArgument(linkedIssueSummarySessionIdsSchema, args[0]),
        ),
        Effect.flatMap((ids) =>
          listLinkedIssueSummaries(ids?.map(SessionId) ?? null, refreshUnreadLinkedIssues),
        ),
      ),
    )
    .with('linked-issues:link', () =>
      sessionAndTarget(args).pipe(
        Effect.flatMap(({ sessionId, target }) => linkIssue(sessionId, target, 'person')),
      ),
    )
    .with('linked-issues:unlink', () =>
      sessionAndTarget(args).pipe(
        Effect.flatMap(({ sessionId, target }) => unlinkIssue(sessionId, target)),
      ),
    )
    .with('issues:linked-sessions', () =>
      requireHostUiArgCount(args, 1).pipe(
        Effect.andThen(decodeSessionOperationArgument(issueLinkedSessionKeysSchema, args[0])),
        Effect.flatMap(listIssueLinkedSessions),
      ),
    )
    .with(
      'issue:read',
      'issues:list',
      'issues:write',
      'issues:create',
      'issues:templates',
      'issues:work-on',
      (c) => dispatchLazyIssueChannel(c, args),
    )
    .exhaustive()
}
