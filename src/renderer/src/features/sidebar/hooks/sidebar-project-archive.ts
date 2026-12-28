import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import type { useNavigate } from '@tanstack/react-router'
import {
  beginSessionRemoval,
  forgetRemovedSessions,
  useSessionStore,
} from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { rejections, settleWithConcurrency } from './session-mutation-concurrency'
import { clearComposerDraftForSession, errorMessage } from './sidebar-action-utils'
import { listProjectSessionSummaries } from './sidebar-project-removal-sessions'
import { withCatalogWorkers } from './sidebar-session-removal'

/** What archiving a project's Sessions reads and moves (see `SidebarProjectActionDeps`). */
interface ProjectArchiveDeps {
  readonly displayProjectName: (path: string) => string
  readonly loadChatSessions: () => Promise<void>
  readonly loadSessionTrees: () => Promise<void>
  readonly navigate: ReturnType<typeof useNavigate>
  readonly queryClient: QueryClient
  readonly showToast: (message: string) => void
  /** Leave every session without creating a new draft session. */
  readonly clearActiveSession: () => void
  /** The live active session, read at the confirmation and once the archives settle. */
  readonly getActiveSessionId: () => string | null
  /** A Sidebar page is open (ADR 0093): the reader stays on it. */
  readonly isOnSidebarPage: () => boolean
  readonly clearTransientDraftContext: () => void
}

/**
 * A reader on one of the archived Sessions returns to the empty home without a draft: archiving is
 * not a request for a new session. A reader on a Sidebar page was not viewing the Session, so only
 * the Session is forgotten.
 */
function leaveArchivedSessions(deps: ProjectArchiveDeps, archivedIds: readonly SessionId[]) {
  // Read live: the user may have opened another session since.
  const active = deps.getActiveSessionId()
  if (active === null || !archivedIds.some((id) => String(id) === active)) return
  deps.clearTransientDraftContext()
  deps.clearActiveSession()
  if (!deps.isOnSidebarPage()) void deps.navigate({ to: '/' })
}

/** One project Session being archived, with the rows hidden with it. */
interface ProjectSessionArchive {
  readonly session: SessionSummary
  /** The Session and the Workers under it that the catalog holds. */
  readonly ids: readonly SessionId[]
  readonly end: () => void
}

/**
 * Reads the lists again once every archive answered: those archived leave the catalog, and those
 * that failed are read by id, since a failure can come after part of a Hive was archived.
 */
async function reloadAfterProjectArchive(
  deps: ProjectArchiveDeps,
  archived: readonly ProjectSessionArchive[],
  failed: readonly ProjectSessionArchive[],
) {
  const failedIds = failed.flatMap((archive) => archive.ids)
  try {
    await Promise.all([
      deps.loadChatSessions(),
      deps.loadSessionTrees(),
      refreshArchivedSessions(deps.queryClient),
      forgetRemovedSessions(archived.flatMap((archive) => archive.ids)),
      failedIds.length > 0
        ? useSessionStore.getState().refreshCatalogSessions(failedIds)
        : Promise.resolve(),
    ])
  } catch (error) {
    deps.showToast(`Failed to refresh sessions: ${errorMessage(error)}`)
  }
}

/** What the toast says when the archive did not go through for every Session, or null. */
function archiveProblem(
  sessionCount: number,
  failures: readonly unknown[],
  cleanupFailures: readonly unknown[],
) {
  if (failures.length > 0) {
    return `Failed to archive ${failures.length.toLocaleString()} of ${sessionsLabel(sessionCount)}: ${errorMessage(failures[0])}`
  }
  if (cleanupFailures.length === 0) return null
  return `Archived, but could not clean up the panels of ${sessionsLabel(cleanupFailures.length)}: ${errorMessage(cleanupFailures[0])}`
}

function sessionsLabel(count: number) {
  return `${count.toLocaleString()} session${count === 1 ? '' : 's'}`
}

/**
 * Archives every Session of the project once the person confirms. Every row leaves at the
 * confirmation, and a reader on one leaves it at once; each Session's drafts and panels go only
 * once the Host archived it. A Session the Host did not archive comes back on its own, after the
 * lists were read again, and a toast says why.
 */
export async function archiveProjectSessions(deps: ProjectArchiveDeps, path: string) {
  const projectSessions = await listProjectSessionSummaries(path)
  const sessionCount = projectSessions.length
  if (sessionCount === 0) return

  const confirmed = await api.showConfirm(
    `Archive ${sessionsLabel(sessionCount)} in ${deps.displayProjectName(path)}?`,
    `Project: ${deps.displayProjectName(path)}`,
  )
  if (!confirmed) return

  // Each Session hides on its own, so a failure brings back only its rows.
  const archives = projectSessions.map((session) => {
    const ids = withCatalogWorkers([session.id])
    return { session, ids, end: beginSessionRemoval(ids, 'archive') }
  }) satisfies ProjectSessionArchive[]
  try {
    leaveArchivedSessions(
      deps,
      archives.flatMap((archive) => archive.ids),
    )
    const cleanupFailures: unknown[] = []
    const results = await settleWithConcurrency(archives, async ({ session }) => {
      await api.archiveSession(session.id)
      await archiveWorkspaceOwner(String(session.id)).catch((error: unknown) => {
        cleanupFailures.push(error)
      })
      clearComposerDraftForSession(session.id)
    })
    const archived = archives.filter((_, index) => results[index]?.status === 'fulfilled')
    const failed = archives.filter((_, index) => results[index]?.status === 'rejected')
    const failures = rejections(results)
    await reloadAfterProjectArchive(deps, archived, failed)
    // A reader who reopened one meanwhile, as with Back, leaves it too now that it is archived.
    leaveArchivedSessions(
      deps,
      archived.flatMap((archive) => archive.ids),
    )
    const problem = archiveProblem(sessionCount, failures, cleanupFailures)
    if (problem !== null) deps.showToast(problem)
  } finally {
    for (const archive of archives) archive.end()
  }
}
