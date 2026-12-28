import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import { useChatStore } from '@/features/chat/state'
import {
  beginSessionRemoval,
  forgetRemovedSessions,
  useSessionStore,
} from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import type { ToastData } from '@/shell/ui-store'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { clearComposerDraftsForSessions, errorMessage } from './sidebar-action-utils'
import { withCatalogWorkers } from './sidebar-session-removal'

/** One merged Session being archived, with the rows hidden with it. */
interface MergedArchive {
  readonly id: SessionId
  /** The Session and the Workers under it that the catalog holds. */
  readonly ids: readonly SessionId[]
  readonly end: () => void
}

/**
 * Reads the lists again: those archived leave the catalog, and those that failed are read by id,
 * since a failure can come after part of a Hive was archived.
 */
async function reloadAfterArchive(
  queryClient: QueryClient,
  archived: readonly MergedArchive[],
  failed: readonly MergedArchive[],
) {
  const failedIds = failed.flatMap((archive) => archive.ids)
  await Promise.all([
    reloadCatalogs(queryClient),
    forgetRemovedSessions(archived.flatMap((archive) => archive.ids)),
    failedIds.length > 0
      ? useSessionStore.getState().refreshCatalogSessions(failedIds)
      : Promise.resolve(),
  ])
}

async function reloadCatalogs(queryClient: QueryClient) {
  await Promise.all([
    useChatStore.getState().loadSessions(),
    useSessionStore.getState().loadSessions(),
    refreshArchivedSessions(queryClient),
  ])
}

/**
 * Bulk-archives merged sessions using `Promise.allSettled` so partial failures still clean up,
 * refresh catalogs, and offer Undo for every session that actually archived. The rows leave at the
 * call, before the Host answers; one it refused comes back once the lists were read again.
 */
export async function archiveMergedSessionsWithUndo(input: {
  readonly sessions: readonly Pick<SessionSummary, 'id'>[]
  readonly verb: 'Archived' | 'Auto-archived'
  readonly queryClient: QueryClient
  readonly showToast: (message: string, variant?: ToastData['variant']) => void
  readonly showActionToast: (data: ToastData) => void
  /**
   * Leaves the open Session when it is one of these: called with every Session at the start, and
   * with those archived at the end, for a reader who reopened one meanwhile.
   */
  readonly leaveSessions?: (sessionIds: readonly SessionId[]) => void
}) {
  // Each Session hides on its own, so a failure brings back only its rows.
  const archives = input.sessions.map(({ id }) => {
    const ids = withCatalogWorkers([id])
    return { id, ids, end: beginSessionRemoval(ids, 'archive') }
  }) satisfies MergedArchive[]
  try {
    input.leaveSessions?.(input.sessions.map((session) => session.id))
    return await archiveHiddenSessions(input, archives)
  } finally {
    for (const archive of archives) archive.end()
  }
}

async function archiveHiddenSessions(
  input: Parameters<typeof archiveMergedSessionsWithUndo>[0],
  archives: readonly MergedArchive[],
) {
  const results = await Promise.allSettled(
    archives.map(async ({ id }) => {
      await api.archiveSession(id)
      // Once the Host commits the archive, local panel cleanup failure must not demote the
      // session out of `succeededIds` (which would hide Undo and leave active state/drafts stale).
      await archiveWorkspaceOwner(String(id)).catch(() => undefined)
      return id
    }),
  )
  const succeededIds: SessionId[] = []
  const reasons: string[] = []
  for (const result of results) {
    if (result.status === 'fulfilled') succeededIds.push(result.value)
    else reasons.push(errorMessage(result.reason))
  }
  const failedCount = reasons.length

  clearComposerDraftsForSessions(succeededIds.map((id) => ({ id })))
  await reloadAfterArchive(
    input.queryClient,
    archives.filter((_, index) => results[index]?.status === 'fulfilled'),
    archives.filter((_, index) => results[index]?.status === 'rejected'),
  ).catch((error: unknown) => {
    input.showToast(`Failed to refresh sessions: ${errorMessage(error)}`, 'error')
  })
  if (succeededIds.length === 0) {
    if (failedCount > 0 && input.verb === 'Archived') {
      input.showToast(`Failed to archive merged sessions: ${reasons[0] ?? ''}`, 'error')
    }
    return succeededIds
  }
  input.leaveSessions?.(succeededIds)

  const plural = succeededIds.length === 1 ? '' : 's'
  const suffix = failedCount > 0 ? ` (${String(failedCount)} failed: ${reasons[0] ?? ''})` : ''
  input.showActionToast({
    message: `${input.verb} ${String(succeededIds.length)} merged session${plural}${suffix}`,
    dismissible: true,
    action: {
      label: 'Undo',
      onClick: () => {
        void Promise.allSettled(succeededIds.map((id) => api.unarchiveSession(id)))
          .then(async (restoreResults) => {
            const restoreFailed = restoreResults.filter((r) => r.status === 'rejected').length
            await reloadCatalogs(input.queryClient)
            if (restoreFailed > 0) {
              input.showToast('Failed to restore one or more archived sessions.', 'error')
            }
          })
          .catch((error: unknown) => {
            input.showToast(`Failed to restore archived sessions: ${errorMessage(error)}`, 'error')
          })
      },
    },
  })
  return succeededIds
}
