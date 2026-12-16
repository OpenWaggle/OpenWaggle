import { Brain, Check, Clock, Pencil, Plus, Search, TriangleAlert } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

/** The signs Memory's brain can carry, one per thing a Memory row says happened. */
const BADGES = {
  loaded: Check,
  saved: Plus,
  updated: Pencil,
  waiting: Clock,
  searched: Search,
  unavailable: TriangleAlert,
} as const

export type MemoryIconBadge = keyof typeof BADGES

/** Heavier than the brain's 2 so the small sign keeps the same line weight on screen. */
const BADGE_STROKE_WIDTH = 3

/**
 * Memory's icon (#622): lucide's brain, with a small sign in its bottom-right corner when a row
 * says what happened to the notes. Decorative, as the row's text says it; it takes its colour and
 * size from `className`, and the sign follows the colour.
 */
export function MemoryIcon({
  badge,
  className,
}: {
  readonly badge?: MemoryIconBadge
  readonly className?: string
}) {
  if (badge === undefined) {
    return <Brain aria-hidden="true" data-memory-icon="" className={className} />
  }
  const Badge = BADGES[badge]
  return (
    <span aria-hidden="true" data-memory-icon={badge} className={cn('memory-icon', className)}>
      <Brain className="memory-icon-cut" />
      <Badge className="memory-icon-badge" strokeWidth={BADGE_STROKE_WIDTH} />
    </span>
  )
}
