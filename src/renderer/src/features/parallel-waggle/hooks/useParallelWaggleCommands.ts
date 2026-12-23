import type { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import type {
  AddParallelWaggleAttemptCommand,
  ParallelWaggleOutcome,
  StartParallelWaggleFusionCommand,
} from '@shared/types/parallel-waggle'
import { useQueryClient } from '@tanstack/react-query'
import { applyParallelWaggleGroupEvent } from '@/queries/parallel-waggle-groups'
import { api } from '@/shared/lib/ipc'
import { appliedOrThrow } from '../lib/parallel-waggle-groups'

type GroupCommand<Command> = Omit<Command, 'idempotencyKey' | 'groupId'>

/**
 * The commands the window sends to a group (ADR 0100). Each resolves with what the Host answered,
 * or rejects with the Host's sentence when it refused: a refusal, `not-implemented` while the
 * group service is not there included, is an ordinary error for the caller to show. An answer
 * carries the group afterwards, which goes straight into the cached list.
 */
export function useParallelWaggleCommands(groupId: ParallelWaggleGroupId) {
  const queryClient = useQueryClient()

  function settle(outcome: ParallelWaggleOutcome) {
    const applied = appliedOrThrow(outcome)
    if (applied.group) {
      applyParallelWaggleGroupEvent(queryClient, { type: 'upserted', group: applied.group })
    } else {
      applyParallelWaggleGroupEvent(queryClient, {
        type: 'removed',
        groupId,
        reason: 'archived',
      })
    }
    return applied
  }

  return {
    addAttempt: async (command: GroupCommand<AddParallelWaggleAttemptCommand>) =>
      settle(
        await api.addParallelWaggleAttempt({
          ...command,
          groupId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    startFusion: async (command: GroupCommand<StartParallelWaggleFusionCommand>) =>
      settle(
        await api.startParallelWaggleFusion({
          ...command,
          groupId,
          idempotencyKey: crypto.randomUUID(),
        }),
      ),
    archiveGroup: async () => settle(await api.archiveParallelWaggleGroup({ groupId })),
    renameGroup: async (title: string) =>
      settle(await api.renameParallelWaggleGroup({ groupId, title })),
    detachMember: async (memberId: ParallelWaggleMemberId) =>
      settle(await api.detachParallelWaggleMember({ groupId, memberId })),
    keepMember: async (memberId: ParallelWaggleMemberId, removeOtherWorktrees: boolean) =>
      appliedOrThrow(
        await api.keepParallelWaggleMember({ groupId, memberId, removeOtherWorktrees }),
      ),
  }
}
