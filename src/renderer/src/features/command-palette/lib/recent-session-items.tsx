import { isChatSession } from '@shared/domain/chat-session'
import type { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequestGlyph } from '@shared/types/linked-change-request'
import type { SessionSummary } from '@shared/types/session'
import { findChangeRequestSearchMatch } from '@shared/utils/change-request-search-match'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { Command } from 'lucide-react'
import { projectName } from '@/shared/lib/format'
import type { CoreCommandActions } from './global-command-core-items'

const RECENT_SESSION_LIMIT = 12

type RecentSessionActions = Pick<
  CoreCommandActions,
  'finish' | 'routeToSession' | 'prefetchSession'
>

function sessionItem(
  session: SessionSummary,
  actions: RecentSessionActions,
  runningTerminalCounts: ReadonlyMap<string, number>,
  shown: { readonly section: string; readonly description: string },
) {
  const runningTerminalCount = runningTerminalCounts.get(String(session.id)) ?? 0
  return {
    id: `session:${String(session.id)}`,
    label: session.title || 'Untitled session',
    description: shown.description,
    icon: <Command className="size-3.5" />,
    section: shown.section,
    ...(runningTerminalCount > 0
      ? {
          trailingBadge:
            runningTerminalCount === 1
              ? '1 terminal running'
              : `${String(runningTerminalCount)} terminals running`,
        }
      : {}),
    action: () => actions.finish(() => actions.routeToSession(String(session.id))),
    onIntent: () => actions.prefetchSession(String(session.id), session.projectPath),
  }
}

function newestFirst(sessions: readonly SessionSummary[]) {
  return [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
}

/** The most recently updated Sessions, each opened by choosing it and read ahead by resting on it. */
export function createRecentSessionItems(
  sessions: readonly SessionSummary[],
  actions: RecentSessionActions,
  runningTerminalCounts: ReadonlyMap<string, number> = new Map(),
) {
  return newestFirst(sessions)
    .slice(0, RECENT_SESSION_LIMIT)
    .map((session) =>
      sessionItem(session, actions, runningTerminalCounts, {
        section: 'Recent sessions',
        // A Chat has no project (ADR 0076); "No project" would read as a Session missing one.
        description: isChatSession(session) ? 'Chat' : projectName(session.projectPath),
      }),
    )
}

/** `#123 Fix the login flow`: the request the query matched, as the item's description. */
function requestDescription(request: LinkedChangeRequestGlyph) {
  const reference =
    request.number === null ? '' : changeRequestNumberText(request.provider, request.number)
  return [reference, request.title ?? ''].filter(Boolean).join(' ') || request.url
}

/**
 * The Sessions a query finds by a linked change request, as Sidebar search finds them
 * (`changeRequestSearchMatch`, #702): by the request's number or the words of its title. Those
 * named by number come first, then the most recently updated. Each item names the request it
 * matched. Sessions in `listed` are already in the palette and are left out.
 */
export function createLinkedRequestSessionItems(input: {
  readonly sessions: readonly SessionSummary[]
  readonly actions: RecentSessionActions
  readonly runningTerminalCounts: ReadonlyMap<string, number>
  readonly query: string
  readonly requestsOf: (sessionId: SessionId) => readonly LinkedChangeRequestGlyph[]
  readonly listed: ReadonlySet<string>
}) {
  if (input.query.trim() === '') return []
  const matches = newestFirst(input.sessions).flatMap((session) => {
    if (input.listed.has(`session:${String(session.id)}`)) return []
    const match = findChangeRequestSearchMatch(input.requestsOf(session.id), input.query)
    return match === null ? [] : [{ session, match }]
  })
  return [
    ...matches.filter(({ match }) => match.kind === 'number'),
    ...matches.filter(({ match }) => match.kind === 'title'),
  ]
    .slice(0, RECENT_SESSION_LIMIT)
    .map(({ session, match }) =>
      sessionItem(session, input.actions, input.runningTerminalCounts, {
        section: 'Sessions',
        description: requestDescription(match.request),
      }),
    )
}
