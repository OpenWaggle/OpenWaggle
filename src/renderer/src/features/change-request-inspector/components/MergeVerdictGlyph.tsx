import {
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  GitPullRequestDraft,
  type LucideIcon,
  XCircle,
} from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import type { BlockerKind } from '../model/change-request-merge-blockers'

/** A line of the merge verdict: a blocker of some kind, a note, or nothing blocking. */
export type VerdictGlyphKind = BlockerKind | 'note' | 'clear'

/*
 * The glyph each line of the merge verdict starts with, by what kind of thing it says, and its
 * name for a screen reader. Red is kept for what needs fixing; what waits looks as a running
 * check does in the lists, and a draft is the author's choice, so it stays quiet.
 */
const GLYPH: Readonly<
  Record<
    VerdictGlyphKind,
    { readonly Icon: LucideIcon; readonly tone: string; readonly name: string }
  >
> = {
  blocks: { Icon: XCircle, tone: 'text-error', name: 'Blocks the merge' },
  waits: { Icon: CircleDashed, tone: 'text-warning', name: 'Waiting' },
  draft: { Icon: GitPullRequestDraft, tone: 'text-text-tertiary', name: 'Draft' },
  note: { Icon: CircleAlert, tone: 'text-text-tertiary', name: 'Note' },
  clear: { Icon: CheckCircle2, tone: 'text-success', name: 'Clear' },
}

export function MergeVerdictGlyph({
  kind,
  className,
}: {
  readonly kind: VerdictGlyphKind
  readonly className?: string
}) {
  const { Icon, tone, name } = GLYPH[kind]
  return <Icon role="img" aria-label={name} className={cn('size-3.5 shrink-0', tone, className)} />
}
