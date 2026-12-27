import type { LinkedChangeRequestProviderId } from '@shared/types/linked-change-request'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import type { ChangeRequestMentionState } from '../model/change-request-mention'

/** A request's state as the Host last read it; null before it read the request. */
export type ChangeRequestGlyphState = ChangeRequestMentionState

/** Each state's icon, its colour as GitHub draws it, and its word. */
const GLYPHS = {
  open: { Icon: GitPullRequest, tone: 'text-success', label: 'Open' },
  draft: { Icon: GitPullRequestDraft, tone: 'text-neutral', label: 'Draft' },
  merged: { Icon: GitMerge, tone: 'text-review', label: 'Merged' },
  closed: { Icon: GitPullRequestClosed, tone: 'text-error-text', label: 'Closed' },
  unknown: { Icon: GitPullRequest, tone: 'text-text-tertiary', label: null },
} as const

function glyphOf(state: ChangeRequestGlyphState) {
  return GLYPHS[state ?? 'unknown']
}

/** "Open", "Merged" and so on; null while the state is unknown. */
export function changeRequestStateLabel(state: ChangeRequestGlyphState) {
  return glyphOf(state).label
}

/**
 * The host's word for several requests: "merge requests" on GitLab, "pull requests" elsewhere, as
 * `getChangeRequestTerminology` says it. Written out here: that module is in other chunks, and the
 * change request chunk takes no module another chunk has (`model/chunk-peers.ts`).
 */
export function changeRequestPlural(provider: LinkedChangeRequestProviderId | null) {
  return provider === 'gitlab' ? 'merge requests' : 'pull requests'
}

/**
 * A request's number as its host writes it: `!12` on GitLab, `#12` elsewhere, as
 * `changeRequestNumberText` writes it. Written out here for the same reason as the plural.
 */
export function changeRequestNumber(
  provider: LinkedChangeRequestProviderId | null | undefined,
  number: number,
) {
  return `${provider === 'gitlab' ? '!' : '#'}${String(number)}`
}

/**
 * The request's state glyph. Decorative: the words beside it, or the `label` it is given, say the
 * state for a screen reader.
 */
export function ChangeRequestStateGlyph({
  state,
  className,
  label,
}: {
  readonly state: ChangeRequestGlyphState
  readonly className?: string
  /** Names the glyph when no text beside it says the state. */
  readonly label?: string
}) {
  const { Icon, tone } = glyphOf(state)
  return (
    <Icon
      aria-hidden={label === undefined}
      aria-label={label}
      role={label === undefined ? undefined : 'img'}
      className={cn('size-3.5 shrink-0', tone, className)}
    />
  )
}
