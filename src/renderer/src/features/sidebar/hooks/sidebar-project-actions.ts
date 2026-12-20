import type { RepositoryPath } from '@shared/types/brand'
import type { KeptChatFolder, KeptWorktree } from '@shared/types/chat-folder'
import type { SessionSummary } from '@shared/types/session'
import type { QueryClient } from '@tanstack/react-query'
import type { useNavigate } from '@tanstack/react-router'
import { searchForgetsSentence } from '@/features/sessions/lib'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { api } from '@/shared/lib/ipc'
import type { ToastData } from '@/shell/ui-store'
import { archiveWorkspaceOwner } from '@/shell/workspace-panel-cleanup'
import { openProjectInDraft } from './open-project-in-draft'
import { clearComposerDraftsForSessions, errorMessage } from './sidebar-action-utils'
import { announceDeletionAftermath } from './sidebar-kept-chat-folders'
import {
  listProjectRemovalSessions,
  listProjectSessionSummaries,
} from './sidebar-project-removal-sessions'
import {
  deleteProjectSessionsChildrenFirst,
  deleteRemovedProjectSession,
} from './sidebar-project-session-deletion'

type Navigate = ReturnType<typeof useNavigate>
const SESSION_MUTATION_CONCURRENCY = 8

async function runWithConcurrency<T>(
  items: readonly T[],
  operation: (item: T) => Promise<unknown>,
) {
  let completed = 0
  const failures: unknown[] = []
  for (let offset = 0; offset < items.length; offset += SESSION_MUTATION_CONCURRENCY) {
    const results = await Promise.allSettled(
      items.slice(offset, offset + SESSION_MUTATION_CONCURRENCY).map(operation),
    )
    for (const result of results) {
      if (result.status === 'fulfilled') completed += 1
      else failures.push(result.reason)
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${completed} of ${items.length} operations completed; ${failures.length} failed. Retry to finish the remaining work.`,
      { cause: failures[0] },
    )
  }
}

export interface SidebarProjectActionDeps {
  readonly activeSessionId: string | null
  readonly displayProjectName: (path: string) => string
  readonly expandProject: (path: string) => void
  readonly loadChatSessions: () => Promise<void>
  readonly loadSessionTrees: () => Promise<void>
  readonly navigate: Navigate
  readonly projectPath: string | null
  readonly queryClient: QueryClient
  readonly refreshGit: (path: RepositoryPath | null) => void
  readonly removeProjectReferences: (path: string) => Promise<void>
  readonly selectFolder: () => Promise<string | null>
  readonly setProjectDisplayName: (path: string, name: string) => Promise<void>
  readonly setProjectPath: (path: string) => Promise<void>
  readonly showToast: (message: string) => void
  /** A toast that stays until dismissed, with one action. */
  readonly showPersistentToast: (data: ToastData) => void
  readonly startDraftSession: (projectPath: string | null) => void
  /** Leave every session without creating a new draft session. */
  readonly clearActiveSession: () => void
  /** The live active session, read after the confirmation and the archives settle. */
  readonly getActiveSessionId: () => string | null
  /** A Sidebar page is open (ADR 0093), read when a removal settles: the reader stays on it. */
  readonly isOnSidebarPage: () => boolean
  readonly clearTransientDraftContext: () => void
}

function dependentSessionsById(sessions: readonly SessionSummary[]) {
  const dependentsBySession = new Map<string, SessionSummary[]>()
  const sessionIds = new Set(sessions.map((session) => String(session.id)))
  for (const session of sessions) {
    const dependencyIds = new Set([
      ...(session.lineage?.parentSessionId ? [String(session.lineage.parentSessionId)] : []),
      ...(session.derivation ? [String(session.derivation.sourceSessionId)] : []),
    ])
    for (const dependencyId of dependencyIds) {
      if (!sessionIds.has(dependencyId)) continue
      const dependents = dependentsBySession.get(dependencyId) ?? []
      dependents.push(session)
      dependentsBySession.set(dependencyId, dependents)
    }
  }
  return dependentsBySession
}

export function sessionsInDeletionOrder(sessions: readonly SessionSummary[]) {
  const dependentsBySession = dependentSessionsById(sessions)
  const ordered: SessionSummary[] = []
  const discovered = new Set<string>()
  for (const root of sessions) {
    const stack: { readonly session: SessionSummary; readonly expanded: boolean }[] = [
      { session: root, expanded: false },
    ]
    while (stack.length > 0) {
      const frame = stack.pop()
      if (!frame) break
      const sessionId = String(frame.session.id)
      if (frame.expanded) {
        ordered.push(frame.session)
        continue
      }
      if (discovered.has(sessionId)) continue
      discovered.add(sessionId)
      stack.push({ session: frame.session, expanded: true })
      const dependents = dependentsBySession.get(sessionId) ?? []
      for (let index = dependents.length - 1; index >= 0; index -= 1) {
        const dependent = dependents[index]
        if (dependent) stack.push({ session: dependent, expanded: false })
      }
    }
  }
  return ordered
}

function selectProjectPath(deps: SidebarProjectActionDeps, path: string) {
  return openProjectInDraft(deps, path)
}

async function archiveProjectSessions(deps: SidebarProjectActionDeps, path: string) {
  const projectSessions = await listProjectSessionSummaries(path)
  const sessionCount = projectSessions.length
  if (sessionCount === 0) return

  const confirmed = await api.showConfirm(
    `Archive ${sessionCount} session${sessionCount === 1 ? '' : 's'} in ${deps.displayProjectName(path)}?`,
    `Project: ${deps.displayProjectName(path)}`,
  )
  if (!confirmed) return

  await runWithConcurrency(projectSessions, async (session) => {
    await api.archiveSession(session.id)
    await archiveWorkspaceOwner(String(session.id))
  })
  clearComposerDraftsForSessions(projectSessions)
  await Promise.all([
    deps.loadChatSessions(),
    deps.loadSessionTrees(),
    refreshArchivedSessions(deps.queryClient),
  ])

  // Read live: the user may have opened another session while the archives ran.
  const activeSessionId = deps.getActiveSessionId()
  const archivedActiveSession =
    activeSessionId !== null &&
    projectSessions.some((session) => String(session.id) === activeSessionId)
  // Archiving is not a request for a new session: return to the empty home without a draft. A
  // reader on a Sidebar page was not viewing the Session, so only the Session is forgotten.
  if (archivedActiveSession) {
    deps.clearTransientDraftContext()
    deps.clearActiveSession()
    if (!deps.isOnSidebarPage()) void deps.navigate({ to: '/' })
  }
}

/** What the removal's deletions leave to do once it is over, whether it finished or not. */
interface RemovalAftermath {
  readonly releaseDrafts: (() => void)[]
  /** Chat folders the Trash refused, which stayed where they were (ADR 0076). */
  readonly keptChatFolders: KeptChatFolder[]
  /** Worktrees whose project folder no longer exists, which stayed where they were (#634). */
  readonly keptWorktrees: KeptWorktree[]
}

/**
 * Once the removal is done, the drafts it would not carry are forgotten, carried or not, and the
 * Chat folders and worktrees its deletions kept are named, as the row Delete names them.
 */
async function removeProject(deps: SidebarProjectActionDeps, path: string) {
  const aftermath: RemovalAftermath = { releaseDrafts: [], keptChatFolders: [], keptWorktrees: [] }
  try {
    await removeProjectWith(deps, path, aftermath)
  } finally {
    for (const releaseDraft of aftermath.releaseDrafts) releaseDraft()
    announceDeletionAftermath(deps, aftermath)
  }
}

/**
 * The Chat folders that deleting the project's Sessions moves to the Trash: those of Sessions moved
 * here from Chats, which keep the folder they started in, outside the project (ADR 0076). A count
 * that fails leaves the sentence out.
 */
async function movedChatFoldersSentence(sessions: readonly SessionSummary[]) {
  const owned = await api
    .countOwnedChatFolders(sessions.map((session) => session.id))
    .catch(() => 0)
  if (owned === 0) return ''
  return owned === 1
    ? ' The chat folder of 1 session moved here from Chats moves to the Trash.'
    : ` The chat folders of ${owned.toLocaleString()} sessions moved here from Chats move to the Trash.`
}

async function removeProjectWith(
  deps: SidebarProjectActionDeps,
  path: string,
  aftermath: RemovalAftermath,
) {
  // A Chat moved here counts the Workers it left in its Chat folder, which go with it.
  const removal = await listProjectRemovalSessions(path)
  const projectSessions = removal.all
  const sessionCount = projectSessions.length
  const chatFolders =
    sessionCount > 0 ? await movedChatFoldersSentence(removal.projectSessions) : ''
  // Deleting them takes their history out of the agent's searches (#622 decision 20).
  const searches = sessionCount > 0 ? ` ${searchForgetsSentence('several')}` : ''
  const confirmed = await api.showConfirm(
    `Remove ${deps.displayProjectName(path)} and delete its ${sessionCount} session${sessionCount === 1 ? '' : 's'}?`,
    `Project: ${deps.displayProjectName(path)}\nSessions started in OpenWaggle are deleted permanently.${chatFolders}${searches} Sessions from the pi command keep their Pi files and come back if you add the folder again. If the folder is inside another project, that project lists them instead.`,
  )
  if (!confirmed) return

  const projectSessionIds = new Set(projectSessions.map((session) => String(session.id)))
  try {
    // Discovery stops listing the project's `pi` sessions before the Sessions to delete are read.
    await api.beginProjectRemoval(path)
    const current = await listProjectRemovalSessions(path)
    const currentSessions = current.all
    if (
      currentSessions.length !== projectSessionIds.size ||
      currentSessions.some((session) => !projectSessionIds.has(String(session.id)))
    ) {
      throw new Error(
        'Project sessions changed while confirming removal. Review them and try again.',
      )
    }
    const activeRuns = await api.listActiveRuns()
    await runWithConcurrency(
      activeRuns.filter((run) => projectSessionIds.has(String(run.sessionId))),
      (run) => api.cancelAgent(run.sessionId),
    )
    await deleteProjectSessionsChildrenFirst(
      current.projectSessions,
      async (id) => {
        const kept = await deleteRemovedProjectSession(id, aftermath.releaseDrafts)
        aftermath.keptChatFolders.push(...kept.keptChatFolders)
        aftermath.keptWorktrees.push(...kept.keptWorktrees)
      },
      current.workersOutsideProject,
    )
    // A Session created in the project meanwhile was not confirmed for deletion; keep the project.
    if ((await listProjectSessionSummaries(path)).length > 0) {
      throw new Error(
        'Sessions were added to the project while removing it. Review them and try again.',
      )
    }
  } catch (error) {
    await Promise.allSettled([
      deps.loadChatSessions(),
      deps.loadSessionTrees(),
      refreshArchivedSessions(deps.queryClient),
    ])
    throw error
  }
  clearComposerDraftsForSessions(projectSessions)
  await deps.removeProjectReferences(path)
  await Promise.all([deps.loadChatSessions(), deps.loadSessionTrees()])

  if (projectSessionIds.has(String(deps.activeSessionId)) || deps.projectPath === path) {
    deps.startDraftSession(null)
    deps.refreshGit(null)
    if (!deps.isOnSidebarPage()) void deps.navigate({ to: '/' })
  }
}

export function createSidebarProjectActions(deps: SidebarProjectActionDeps) {
  return {
    archiveSessions: (path: string, _projectSessions: readonly SessionSummary[]) => {
      void archiveProjectSessions(deps, path).catch((error: unknown) => {
        deps.showToast(`Failed to archive project sessions: ${errorMessage(error)}`)
      })
    },
    openProject: async () => {
      const path = await deps.selectFolder()
      if (!path) return
      try {
        await selectProjectPath(deps, path)
      } catch (error) {
        deps.showToast(`Failed to select project: ${errorMessage(error)}`)
      }
    },
    openInFinder: (path: string) => {
      void api.openPath(path).catch((error: unknown) => {
        deps.showToast(`Failed to open project folder: ${errorMessage(error)}`)
      })
    },
    remove: (path: string) => {
      void removeProject(deps, path).catch((error: unknown) => {
        deps.showToast(`Failed to remove project: ${errorMessage(error)}`)
      })
    },
    rename: (path: string, name: string) => {
      void deps.setProjectDisplayName(path, name).catch((error: unknown) => {
        deps.showToast(`Failed to rename project: ${errorMessage(error)}`)
      })
    },
    selectProjectPath: async (path: string) => {
      try {
        await selectProjectPath(deps, path)
      } catch (error) {
        deps.showToast(`Failed to select project: ${errorMessage(error)}`)
      }
    },
  }
}
