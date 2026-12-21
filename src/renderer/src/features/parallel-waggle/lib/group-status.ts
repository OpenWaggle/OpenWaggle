import type {
  ParallelWaggleGroupStatus,
  ParallelWaggleMemberState,
} from '@shared/types/parallel-waggle'
import { resolveSessionStatusPill, type SessionStatus } from '@shared/types/session-status'
import {
  CircleCheck,
  CirclePause,
  GitCompareArrows,
  Loader2,
  MessageCircle,
  XCircle,
} from 'lucide-react'

/** The glyphs the session status pills name, so a group reads like the Session rows around it. */
const STATUS_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  CircleCheck,
  CirclePause,
  GitCompareArrows,
  Loader2,
  MessageCircle,
  XCircle,
}

interface ParallelWaggleStatusView {
  /** The sentence for the status, in the words of the roll-up: Needs you, Running, Done. */
  readonly label: string
  /** The Session status whose indicator this one matches, so the colours are the same roles. */
  readonly sessionStatus: SessionStatus
}

/** The group's roll-up, as the Session status it reads like (needs-you is a question waiting). */
const GROUP_STATUS: Record<ParallelWaggleGroupStatus, ParallelWaggleStatusView> = {
  'needs-you': { label: 'Needs you', sessionStatus: 'awaiting-input' },
  running: { label: 'Running', sessionStatus: 'working' },
  done: { label: 'Done', sessionStatus: 'completed' },
  failed: { label: 'Failed', sessionStatus: 'error' },
}

const MEMBER_STATE: Record<ParallelWaggleMemberState, ParallelWaggleStatusView> = {
  preparing: { label: 'Preparing', sessionStatus: 'connecting' },
  running: { label: 'Running', sessionStatus: 'working' },
  'needs-you': { label: 'Needs you', sessionStatus: 'awaiting-input' },
  done: { label: 'Done', sessionStatus: 'completed' },
  failed: { label: 'Failed', sessionStatus: 'error' },
  stopped: { label: 'Stopped', sessionStatus: 'idle' },
}

/** How a status draws: its words, glyph, colour role and animation. */
function statusAppearance(view: ParallelWaggleStatusView) {
  const pill = resolveSessionStatusPill(view.sessionStatus)
  return {
    label: view.label,
    Icon: pill ? (STATUS_ICONS[pill.icon] ?? null) : CirclePause,
    colorVar: pill?.colorVar ?? 'var(--color-text-tertiary)',
    animateClass: pill?.animateClass ?? null,
  }
}

export function groupStatusAppearance(status: ParallelWaggleGroupStatus) {
  return statusAppearance(GROUP_STATUS[status])
}

export function memberStateAppearance(state: ParallelWaggleMemberState) {
  return statusAppearance(MEMBER_STATE[state])
}
