import type { MemoryAlwaysLoadedGroup } from '@shared/types/memory-notes-page'
import { cn } from '@/shared/lib/cn'

const PERCENT = 100

/**
 * How much of the always-loaded limit the pinned notes take, by OpenWaggle's own estimate of
 * three characters per token (#622 decision 16). Red once they take more than the limit.
 */
export function AlwaysLoadedMeter({ group }: { readonly group: MemoryAlwaysLoadedGroup }) {
  const over = group.tokens > group.limitTokens
  const filled = Math.min(PERCENT, (group.tokens / group.limitTokens) * PERCENT)
  return (
    <span className="flex items-center gap-2">
      {/* The figures beside it say what the bar shows. */}
      <span
        aria-hidden="true"
        className="flex h-1.5 w-30 overflow-hidden rounded-full bg-bg-tertiary"
      >
        <span
          className={cn('h-full', over ? 'bg-error' : 'bg-accent-fill')}
          style={{ width: `${String(filled)}%` }}
        />
      </span>
      <span className={cn('text-xs tabular-nums', over ? 'text-error-text' : 'text-text-tertiary')}>
        {group.tokens.toLocaleString()} / {group.limitTokens.toLocaleString()} tokens
        {over ? <span className="sr-only"> (over the limit)</span> : null}
      </span>
    </span>
  )
}
