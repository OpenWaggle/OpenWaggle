import type { ParallelWaggleMemberId, SessionId } from '@shared/types/brand'
import type { LineupModel, ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import { isFusion } from '../lib/parallel-waggle-groups'
import { keptWorktreesNotice } from '../lib/kept-worktrees-notice'
import type { useFuseFlow } from './useFuseFlow'
import { useParallelWaggleCommands } from './useParallelWaggleCommands'
import { useParallelWaggleNavigation } from './useParallelWaggleNavigation'

/**
 * What the Overview's buttons do: each sends one group command, or opens a member, and keeps
 * the Host's sentence when it refuses. `busy` holds the buttons while a command is out; `error`
 * is the last refusal or failure, until the next command.
 */
export function useOverviewActions(
  group: ParallelWaggleGroupSummary,
  fuse: ReturnType<typeof useFuseFlow>,
) {
  const commands = useParallelWaggleCommands(group.id)
  const navigation = useParallelWaggleNavigation()
  const navigate = useNavigate()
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
    archiveGroup: () =>
      run('Could not archive the group.', async () => {
        await commands.archiveGroup()
        await navigate({ to: '/' })
      }),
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
    archiveMember: (sessionId: SessionId) =>
      run('Could not archive it.', async () => {
        await api.archiveSession(sessionId)
      }),
  }
}
