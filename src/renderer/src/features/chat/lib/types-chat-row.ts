import type { RunMode, WorktreeLaunchSnapshot } from '@shared/types/background-run'
import type { SessionBranchId, SupportedModelId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { SessionInterruptedRun } from '@shared/types/session'
import type { MemoryTranscriptMarker } from '@shared/types/memory'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import type {
  AgentTransportCustomEvent,
  AgentTransportInteractionRequestEvent,
  AgentTransportInteractionResolvedEvent,
} from '@shared/types/stream'
import type { WaggleAgentColor, WaggleMessageMetadata } from '@shared/types/waggle'

/** A retry's wait as its status row shows it (`retryStatusLabel`). */
export interface RetryWait {
  readonly attempt: number
  readonly maxAttempts: number
  readonly delayMs: number
  /** When the wait ends, in epoch milliseconds: the row counts down to it. */
  readonly endsAt: number
  /** The provider whose rate-limit wait this is (#511). */
  readonly rateLimitedBy?: string
  /** When a wait for a usage limit to reset ends (ADR 0092): the row names the clock time. */
  readonly retriesAt?: number
}

export type AgentInteractionEvent =
  | AgentTransportInteractionRequestEvent
  | AgentTransportInteractionResolvedEvent

export interface AgentInteractionTranscriptItem {
  readonly request: AgentTransportInteractionRequestEvent
  readonly resolution?: AgentTransportInteractionResolvedEvent
}

// ─── Turn Divider Props ──────────────────────────────────────

export interface TurnDividerProps {
  turnNumber: number
  agentLabel: string
  agentColor: WaggleAgentColor
  agentModel?: SupportedModelId
}

// ─── Waggle Info ──────────────────────────────────────────────

export interface WaggleInfo {
  agentLabel: string
  agentColor: WaggleAgentColor
}

export interface MessageChatRow {
  type: 'message'
  message: UIMessage
  isStreaming: boolean
  isRunActive: boolean
  showTurnDivider: boolean
  turnDividerProps?: TurnDividerProps
  assistantModel?: SupportedModelId
  waggle?: WaggleInfo
  waggleMeta?: WaggleMessageMetadata
  /**
   * In a folded turn: `folded`, its terminal message, renders only its final text part and its note
   * changes; `notes-only`, a message of the work that changed notes, renders only those (#622).
   */
  turnPresentation?: 'folded' | 'notes-only'
  /**
   * The settled turn's reply, which can be continued from, forked after, or copied
   * (`markTurnReplies`); `latest` is the transcript's last one.
   */
  replyActions?: 'reply' | 'latest'
}

/** The quiet row standing in for one settled turn's work (ADR 0034). */
export interface TurnFoldChatRow {
  type: 'turn-fold'
  /** Stable within a session: derived from the turn's first row id. */
  turnKey: string
  id: string
  label: string
  durationMs: number | null
  interrupted: boolean
  agentColor?: WaggleAgentColor
}

export interface WaggleTurnChatRow {
  type: 'waggle-turn'
  id: string
  turnDividerProps: TurnDividerProps
  agentColor: WaggleAgentColor
  messages: MessageChatRow[]
  /** ADR 0034: the whole agent turn collapsed behind `foldRow`. */
  folded?: boolean
  /** Rendered inside the section, between the turn pill and the terminal message. */
  foldRow?: TurnFoldChatRow
  /**
   * The error the turn's last response failed with. Absent when a later response answered the
   * turn, and on the Run's last failed turn while the Run error row shows the same failure.
   */
  failure?: string
}

/**
 * An interrupted Run the transcript shows: the Host's record of it, or the window's own of a Run
 * it settled because the Session Host exited first (`windowRecord`), until the Host's record comes.
 * `hostStopped` says this window saw the Session Host stop under the Run while it stayed open;
 * without it, the Run stopped while the app was closed.
 */
export type ShownInterruptedRun = SessionInterruptedRun & {
  readonly hostStopped?: true
  readonly windowRecord?: true
}

// ─── ChatRow Discriminated Union ──────────────────────────

export type ChatRow =
  | {
      type: 'interrupted-run'
      runId: string
      branchId: SessionBranchId
      runMode: RunMode
      model: SupportedModelId
      interruptedAt: number
      hostStopped?: true
      windowRecord?: true
    }
  | MessageChatRow
  | TurnFoldChatRow
  | { type: 'worktree-launch'; id: string; sessionId: string; launch: WorktreeLaunchSnapshot }
  | WaggleTurnChatRow
  | { type: 'agent-loop-custom-message'; event: AgentTransportCustomEvent }
  | { type: 'agent-loop-interaction'; item: AgentInteractionTranscriptItem }
  | { type: 'branch-summary'; id: string; summary: string }
  /** Memory's line in the transcript: notes loaded, changed elsewhere, or unavailable (#622). */
  | { type: 'memory-marker'; id: string; marker: MemoryTranscriptMarker }
  /** Where a Chat moved to a project, in its transcript (ADR 0076). */
  | { type: 'moved-to-project'; id: string; projectPath: string }
  /** Who stopped an interrupted turn, under its last message (#667). */
  | { type: 'run-stopped'; id: string; stopper: SessionRunStopper }
  | {
      type: 'compaction-summary'
      id: string
      summary: string
      tokensBefore: number
      reason?: 'manual' | 'threshold' | 'overflow'
    }
  | {
      type: 'compaction-status'
      id: string
      anchorMessageCount: number
      announce: boolean
      state:
        | 'manual-running'
        | 'manual-complete'
        | 'automatic-running'
        | 'automatic-complete'
        | 'legacy-complete'
    }
  | {
      type: 'phase-indicator'
      label: string
      elapsedMs: number
      /** Pi extension status lines (`ctx.ui.setStatus`) for the Run, under the label. */
      details?: readonly { readonly key: string; readonly text: string }[]
    }
  | {
      type: 'retry-status'
      attempt: number
      /** The wait the row counts down; its text is `retryStatusLabel` at the row's clock. */
      wait: RetryWait
    }
  | {
      type: 'error'
      error: Error
      lastUserMessage: string | null
      dismissedError: string | null
      sessionId: string | null
    }
