import type { WagglePreset } from '@shared/types/waggle'
import { Plus } from 'lucide-react'
import { AGENT_BG } from '@/features/waggle/lib'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { pairName, pairRuleText } from '../../../lib/waggle-pairs'

const CARD_CLASS = 'flex min-h-30 gap-2 rounded-xl border p-4 text-left transition-colors'

function AgentDot({ color }: { readonly color: WagglePreset['config']['agents'][0]['color'] }) {
  return <span className={cn('size-2 shrink-0 rounded-full', AGENT_BG[color])} />
}

function PairCard({
  pair,
  selected,
  onSelect,
}: {
  readonly pair: WagglePreset
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const [first, second] = pair.config.agents
  return (
    <Button
      variant="unstyled"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        CARD_CLASS,
        'flex-col items-stretch',
        selected
          ? 'border-text-tertiary bg-bg-tertiary'
          : 'border-border-light bg-bg-secondary hover:border-text-muted',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-semibold text-text-primary">
          {pairName(pair)}
        </span>
        {pair.isBuiltIn ? <span className="text-xs text-text-muted">Built-in</span> : null}
      </span>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-text-secondary">
        <AgentDot color={first.color} />
        <span className="min-w-0 truncate">{first.label}</span>
        <span className="text-text-muted">then</span>
        <AgentDot color={second.color} />
        <span className="min-w-0 truncate">{second.label}</span>
      </span>
      <span className="mt-auto text-xs text-text-muted">{pairRuleText(pair.config)}</span>
    </Button>
  )
}

/** The Pairs as a three-column grid of cards, the selected one raised, and a "New pair" card. */
export function PairCards({
  pairs,
  selectedId,
  onSelect,
  onCreate,
}: {
  readonly pairs: readonly WagglePreset[]
  readonly selectedId: string | null
  readonly onSelect: (id: string) => void
  readonly onCreate: () => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 @min-[640px]/settings:grid-cols-3">
      {pairs.map((pair) => (
        <PairCard
          key={pair.id}
          pair={pair}
          selected={pair.id === selectedId}
          onSelect={() => onSelect(pair.id)}
        />
      ))}
      <Button
        variant="unstyled"
        onClick={onCreate}
        className={cn(
          CARD_CLASS,
          'flex-row items-center justify-center border-dashed border-border-light text-text-tertiary hover:text-text-primary',
        )}
      >
        <Plus className="size-3.5" />
        <span className="text-xs font-medium">New pair</span>
      </Button>
    </div>
  )
}
