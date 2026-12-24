import type { SessionBranchId } from '@shared/types/brand'
import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type { TurnCheckpointSummary } from '@shared/types/turn-diff'
import type { MessageBubbleRuntime } from './MessageBubble'

export interface ChatRowRenderContext {
  readonly runtime: MessageBubbleRuntime
  readonly extensions: {
    readonly registry: ExtensionContributionRegistryView | null
    readonly projectPaths: readonly string[]
  }
  /** Turn checkpoints keyed by their anchored terminal assistant message id (ADR 0034). */
  readonly turnsByAnchorNodeId: ReadonlyMap<string, TurnCheckpointSummary>
  readonly actions: {
    readonly onDismissInterruptedRun?: (runId: string, branchId: SessionBranchId) => void
    readonly onBranchFromMessage?: (messageId: string) => void
    readonly onForkFromMessage?: (messageId: string) => void
    readonly onForkFromResponse?: (messageId: string) => void
    /** Present for a root Session that is in no Parallel Waggle group. */
    readonly onAskOtherModels?: (messageId: string) => void
    /**
     * The Host holds the Session (a Run, until it settles, or a compaction): no branch or copy is
     * offered.
     */
    readonly copiesBlocked?: boolean
    readonly onViewTurnDiff?: (messageId: string) => void
    readonly onOpenTurnDiff?: (messageId: string, filePath?: string) => void
    readonly turnAnchorMessageIds?: ReadonlySet<string>
    readonly onToggleTurnFold?: (turnKey: string) => void
  }
  readonly onOpenSettings?: () => void
  readonly onRetry?: (content: string) => void
  readonly onDismissError: (message: string) => void
}
