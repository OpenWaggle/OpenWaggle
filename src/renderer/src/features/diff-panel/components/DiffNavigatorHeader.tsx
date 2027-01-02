import { TextInput } from '@/shared/ui/TextInput'

interface DiffNavigatorHeaderProps {
  readonly query: string
  readonly onQueryChange: (query: string) => void
  readonly viewedCount: number
  readonly totalCount: number
}

const PERCENT_SCALE = 100

/** Compact file filter and `x/y viewed` progress bar at the top of the Changed-file navigator. */
export function DiffNavigatorHeader({
  query,
  onQueryChange,
  viewedCount,
  totalCount,
}: DiffNavigatorHeaderProps) {
  const pct = totalCount > 0 ? Math.round((viewedCount / totalCount) * PERCENT_SCALE) : 0
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-border px-2 py-2">
      <TextInput
        inputSize="sm"
        value={query}
        placeholder="Filter files"
        aria-label="Filter changed files"
        spellCheck={false}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && query.length > 0) {
            event.stopPropagation()
            onQueryChange('')
          }
        }}
      />
      {totalCount > 0 ? (
        <div className="flex items-center gap-2">
          <div
            aria-hidden="true"
            className="h-1 flex-1 overflow-hidden rounded-full bg-bg-tertiary"
          >
            <div
              className="h-full rounded-full bg-accent-fill transition-[width]"
              style={{ width: `${String(pct)}%` }}
            />
          </div>
          <span className="shrink-0 text-xs tabular-nums text-text-tertiary">
            {viewedCount}/{totalCount} viewed
          </span>
        </div>
      ) : null}
    </div>
  )
}
