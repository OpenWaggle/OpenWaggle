import type { SessionSummary } from '@shared/types/session'
import type { QueenWorkerAttention } from './worker-attention'

export type IdleCardSignalKind =
  | 'edit-wait'
  | 'workers-need-you'
  | 'popped-out'
  | 'unsent-draft'
  | 'terminals-running'

export interface IdleCardSignal {
  readonly kind: IdleCardSignalKind
  readonly label: string
  readonly tone: 'warning' | 'info'
}

interface ComposerDraftSnapshot {
  readonly activeDraftContextKey: string | null
  readonly input: string
  readonly attachments: readonly unknown[]
  readonly scopedDrafts: Readonly<
    Record<string, { readonly input: string; readonly attachments: readonly unknown[] }>
  >
}

const FOLLOW_UP_STASH_PREFIX = 'follow-up-edit:'

/**
 * True when `sessionId` holds unsent text or attachments in the composer store.
 *
 * Reads live `input`/`attachments` for `activeDraftContextKey` instead of a stale `scopedDrafts`
 * snapshot, and ignores the internal follow-up-edit stash key.
 */
export function sessionHasUnsentDraft(state: ComposerDraftSnapshot, sessionId: string) {
  const marker = `session:${sessionId}:`
  const activeKey = state.activeDraftContextKey
  if (activeKey?.includes(marker)) {
    if (state.input.trim().length > 0 || state.attachments.length > 0) return true
  }
  for (const key in state.scopedDrafts) {
    if (key === activeKey || key.startsWith(FOLLOW_UP_STASH_PREFIX) || !key.includes(marker)) {
      continue
    }
    const draft = state.scopedDrafts[key]
    if (draft !== undefined && (draft.input.trim().length > 0 || draft.attachments.length > 0)) {
      return true
    }
  }
  return false
}

/**
 * Highest-priority idle signal for Zone 1 of a 3-Zone Session card, or `null` when quiet.
 *
 * Truly quiet idle cards omit Zone 1 instead of repeating a workspace tag above the branch bar.
 */
export function resolveIdleCardSignal(input: {
  readonly session: SessionSummary
  readonly workerAttention: QueenWorkerAttention
  readonly poppedOut: boolean
  readonly hasUnsentDraft: boolean
  readonly terminalCount: number
}) {
  if (input.session.followUpEditHeldAt !== undefined) {
    return {
      kind: 'edit-wait',
      label: 'Waiting on your edit',
      tone: 'warning',
    } satisfies IdleCardSignal
  }
  const needYou = input.workerAttention.needYou
  if (input.session.lineage?.role === 'queen' && needYou > 0) {
    return {
      kind: 'workers-need-you',
      label: needYou === 1 ? '1 Worker needs you' : `${String(needYou)} Workers need you`,
      tone: 'warning',
    } satisfies IdleCardSignal
  }
  if (input.poppedOut) {
    return { kind: 'popped-out', label: 'Popped out', tone: 'info' } satisfies IdleCardSignal
  }
  if (input.hasUnsentDraft) {
    return { kind: 'unsent-draft', label: 'Unsent draft', tone: 'info' } satisfies IdleCardSignal
  }
  if (input.terminalCount > 0) {
    return {
      kind: 'terminals-running',
      label:
        input.terminalCount === 1
          ? '1 terminal running'
          : `${String(input.terminalCount)} terminals running`,
      tone: 'info',
    } satisfies IdleCardSignal
  }
  return null
}
