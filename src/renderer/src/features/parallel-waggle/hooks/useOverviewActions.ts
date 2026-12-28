import type { ParallelWaggleMemberId, SessionId } from '@shared/types/brand'
import type { LineupModel, ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import {
  beginSessionRemoval,
  forgetRemovedSessions,
  useSessionStore,
} from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { isFusion } from '../lib/parallel-waggle-groups'
import { keptWorktreesNotice } from '../lib/kept-worktrees-notice'
import { beginGroupArchive } from '../state/archiving-groups-store'
import type { useFuseFlow } from './useFuseFlow'
import { useParallelWaggleCommands } from './useParallelWaggleCommands'
import { useParallelWaggleNavigation } from './useParallelWaggleNavigation'

/**
 * Reads again what an archive changed: the groups, the Sessions (read by id, as the sidebar does
 * after its own archive) and the archived lists. Refused ones keep their rows while they are read:
 * dropped, a failed read would leave them missing.
 */
async function reloadAfterArchive(
  queryClient: QueryClient,
  sessionIds: readonly SessionId[],
  refused: boolean,
) {
  try {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.parallelWaggleGroups }),
      refused
        ? useSessionStore.getState().refreshCatalogSessions(sessionIds)
        : forgetRemovedSessions(sessionIds),
      refreshArchivedSessions(queryClient),
    ])
  } catch (error) {
    showError(ipcFailureMessage(error, 'Could not read the sessions again.'))
  }
}

function showError(message: string) {
  useUIStore.getState().showToast(message, 'error')
}

/**
 * Archives every Session of the group. The group, and its members wherever they are listed, leave
 * at the click, and so does the reader, for the home page. If the Host refuses, or archives only
 * some members and keeps the group for the rest, the group comes back with what the Host kept and
 * a toast says so; the reader stays where they are.
 */
async function archiveGroup(
  group: ParallelWaggleGroupSummary,
  archive: () => Promise<unknown>,
  navigate: ReturnType<typeof useNavigate>,
  queryClient: QueryClient,
) {
  const sessionIds = group.members.map((member) => member.sessionId)
  const endGroupArchive = beginGroupArchive(group.id)
  const endRemoval = beginSessionRemoval(sessionIds, 'archive')
  void navigate({ to: '/' })
  try {
    const refusal = await archive().then(
      () => null,
      (cause: unknown) => ipcFailureMessage(cause, 'Could not archive the group.'),
    )
    await reloadAfterArchive(queryClient, sessionIds, refusal !== null)
    if (refusal !== null) {
      showError(refusal)
      return
    }
    // The Host answers a partial archive as applied; the catalog read back says which stayed.
    const listed = new Set(useSessionStore.getState().sessions.map((session) => session.id))
    const kept = sessionIds.filter((id) => listed.has(id)).length
    if (kept > 0) {
      showError(`Could not archive ${kept} of the ${sessionIds.length} sessions of ${group.title}.`)
    }
  } finally {
    endGroupArchive()
    endRemoval()
  }
}

/**
 * Archives one member's Session: its card leaves the group at the click, and comes back with a
 * toast if the Host refuses. The buttons stay live, so another member can be archived meanwhile.
 */
async function archiveMember(sessionId: SessionId, queryClient: QueryClient) {
  const endRemoval = beginSessionRemoval([sessionId], 'archive')
  try {
    const refusal = await api.archiveSession(sessionId).then(
      () => null,
      (cause: unknown) => ipcFailureMessage(cause, 'Could not archive it.'),
    )
    await reloadAfterArchive(queryClient, [sessionId], refusal !== null)
    if (refusal !== null) showError(refusal)
  } finally {
    endRemoval()
  }
}

/**
 * What the Overview's buttons do: each sends one group command, or opens a member, and keeps
 * the Host's sentence when it refuses. `busy` holds the buttons while a command is out; `error`
 * is the last refusal or failure, until the next command. The archives are shown at the click
 * instead, and say a refusal in a toast, since archiving the group leaves the Overview.
 */
export function useOverviewActions(
  group: ParallelWaggleGroupSummary,
  fuse: ReturnType<typeof useFuseFlow>,
) {
  const commands = useParallelWaggleCommands(group.id)
  const navigation = useParallelWaggleNavigation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(failure: string, command: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await command()
      return true
    } catch (cause) {
      setError(ipcFailureMessage(cause, failure))
      return false
    } finally {
      setBusy(false)
    }
  }

  return {
    busy,
    error,
    addModel: (selection: LineupModel, variantLabel?: string) =>
      run('Could not add the model.', async () => {
        await commands.addAttempt({
          selection,
          ...(variantLabel ? { variantLabel } : {}),
        })
      }),
    renameGroup: (title: string) =>
      run('Could not rename the group.', async () => {
        await commands.renameGroup(title)
      }),
    archiveGroup: () => archiveGroup(group, commands.archiveGroup, navigate, queryClient),
    startFusion: () =>
      run('Could not start the fusion.', async () => {
        if (fuse.model === null) return
        const applied = await commands.startFusion({
          memberIds: fuse.selected,
          model: fuse.model,
          thinkingLevel: fuse.thinkingLevel,
        })
        fuse.cancel()
        // The Fusion is an ordinary Session from the moment it starts: open it.
        const created = new Set(applied.createdMemberIds)
        const fusion = applied.group?.members.find(
          (member) => isFusion(member) && created.has(member.id),
        )
        if (fusion) await navigation.openSession(String(fusion.sessionId))
      }),
    keepMember: (
      memberId: ParallelWaggleGroupSummary['members'][number]['id'],
      removeOthers: boolean,
    ) =>
      run('Could not keep it.', async () => {
        const kept = await commands.keepMember(memberId, removeOthers)
        // Asked to remove them and some stayed: say why, calmly, as the Host's sentences.
        const notice = removeOthers ? keptWorktreesNotice(kept.worktrees) : null
        if (notice !== null) useUIStore.getState().showToast(notice)
        await navigation.openSession(String(kept.keptSessionId))
      }),
    detachMember: (memberId: ParallelWaggleMemberId) =>
      run('Could not detach it.', async () => {
        await commands.detachMember(memberId)
      }),
    archiveMember: (sessionId: SessionId) => archiveMember(sessionId, queryClient),
  }
}
