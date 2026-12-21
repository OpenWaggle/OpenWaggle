import { Check, Cpu } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

/** A choice in the model list that names no model, such as "Session model". */
export interface ModelSelectorInherit {
  readonly label: string
  readonly selected: boolean
  readonly onSelect: () => void
}

export function ModelSelectorInheritRow({ inherit }: { readonly inherit: ModelSelectorInherit }) {
  return (
    <div
      role="option"
      tabIndex={-1}
      aria-selected={inherit.selected}
      aria-label={inherit.label}
      onClick={inherit.onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          inherit.onSelect()
        }
      }}
      className={cn(
        'group mb-px flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left transition-colors',
        'cursor-pointer text-text-primary hover:bg-bg-hover',
        inherit.selected && 'bg-bg-active',
      )}
    >
      <Cpu aria-hidden="true" className="size-4 shrink-0 text-text-tertiary" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{inherit.label}</span>
      {inherit.selected && <Check className="size-3 shrink-0 text-accent" />}
    </div>
  )
}
