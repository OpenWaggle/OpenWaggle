import { Check, GitBranch, Waypoints } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

/**
 * A choice in the picker that is no single model: a Waggle mode (Parallel Waggle or Sequential
 * Waggle). Picking one starts that mode in the composer; picking a model leaves it.
 */
export interface ModelSelectorMode {
  readonly id: 'parallel' | 'sequential'
  readonly label: string
  readonly description: string
  readonly selected: boolean
  readonly onSelect: () => void
}

export const MODE_ICON = { parallel: GitBranch, sequential: Waypoints } as const

const SECTION_LABEL_CLASS = 'px-2.5 pt-1 pb-1 text-xs font-medium text-text-muted'

function ModeRow({ mode }: { readonly mode: ModelSelectorMode }) {
  const Icon = MODE_ICON[mode.id]
  return (
    <div
      role="option"
      tabIndex={-1}
      aria-selected={mode.selected}
      aria-label={mode.label}
      onClick={mode.onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          mode.onSelect()
        }
      }}
      className={cn(
        'group flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors',
        'cursor-pointer text-text-primary hover:bg-bg-hover',
        mode.selected && 'bg-bg-active',
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-text-tertiary" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{mode.label}</span>
        <span className="block text-xs text-text-tertiary">{mode.description}</span>
      </span>
      {mode.selected && <Check className="mt-1 size-3 shrink-0 text-accent" />}
    </div>
  )
}

/** The picker's top section, with the "Models" label that separates it from the list below. */
export function ModelSelectorModeRows({ modes }: { readonly modes: readonly ModelSelectorMode[] }) {
  return (
    <div>
      <div className={SECTION_LABEL_CLASS}>Waggle</div>
      {modes.map((mode) => (
        <ModeRow key={mode.id} mode={mode} />
      ))}
      <div className="mx-1 my-1.5 h-px bg-border" />
      <div className={SECTION_LABEL_CLASS}>Models</div>
    </div>
  )
}
