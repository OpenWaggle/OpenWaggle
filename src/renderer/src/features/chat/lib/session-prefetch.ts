import { RepositoryPath, type SessionId } from '@shared/types/brand'
import type { QueryClient } from '@tanstack/react-query'
import { useGitStore } from '@/features/git/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { extensionContributionsQueryOptions } from '@/queries/extensions'
import { sessionMcpEnabledQueryOptions } from '@/queries/mcp-configuration'
import { rendererQueryClient } from '@/queries/query-client'
import { createRendererLogger } from '@/shared/lib/logger'
import { sessionFollowUpQueueOptions } from '../hooks/session-follow-up-queue-options'
import { useChatStore } from '../state/chat-store'

const logger = createRendererLogger('session-prefetch')

export interface SessionPrefetchTarget {
  readonly sessionId: SessionId
  /**
   * The Session's project, which keys the reads scoped to it; null for a Session without one.
   * Omitted where the row does not know it (a Hive member): the open project is used.
   */
  readonly projectPath?: string | null
}

/**
 * Warms what the chat view reads when it opens a Session, in the caches the open reads: the
 * detail and its transcript window (`sessionById`), the workspace (tree, branch and draft key),
 * its project's branch list (the Git store's per-repository cache), and the Follow-up queue, MCP
 * switch and extension contributions (TanStack Query).
 *
 * Idempotent: each read is skipped when cached and shared while in flight, and an open that starts
 * meanwhile joins it. Nothing on screen changes, the active Session included.
 */
export function prefetchSession(
  target: SessionPrefetchTarget,
  queryClient: QueryClient = rendererQueryClient,
) {
  const { sessionId } = target
  if (useChatStore.getState().activeSessionId === sessionId) return
  const projectPath =
    target.projectPath === undefined
      ? usePreferencesStore.getState().settings.projectPath
      : target.projectPath
  useChatStore.getState().prefetchSessionDetail(sessionId)
  useSessionStore.getState().prefetchSessionWorkspace(sessionId)
  if (projectPath) useGitStore.getState().prefetchBranches(RepositoryPath(projectPath))
  // `query` returns fresh cached data and shares a fetch in flight, as each hook's read does.
  warm(sessionId, queryClient.query(sessionFollowUpQueueOptions(sessionId)))
  warm(sessionId, queryClient.query(sessionMcpEnabledQueryOptions(String(sessionId))))
  warm(
    sessionId,
    queryClient.query(
      extensionContributionsQueryOptions(projectPath ? [projectPath] : [], {
        sessionId: String(sessionId),
      }),
    ),
  )
}

/** A failed read ahead is only logged: the open reads it again and reports its own failure. */
function warm(sessionId: SessionId, read: Promise<unknown>) {
  void read.catch((error: unknown) => {
    logger.warn('Failed to prefetch session data', {
      sessionId: String(sessionId),
      message: error instanceof Error ? error.message : String(error),
    })
  })
}
