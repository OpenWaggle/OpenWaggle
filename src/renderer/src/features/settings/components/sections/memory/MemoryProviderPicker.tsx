import type { MemoryProviderChoice } from '@shared/types/memory'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { MEMORY_PROVIDER_OPTIONS } from './memory-provider-options'

/**
 * "Where notes are kept" (#622 decisions 5 and 24): one option per provider, the one in use marked.
 * `shown` is the option whose setup the page shows, which may not be in use yet.
 */
export function MemoryProviderPicker(props: {
  readonly active: MemoryProviderChoice
  readonly shown: MemoryProviderChoice
  readonly pending: boolean
  readonly onChoose: (choice: MemoryProviderChoice) => void
}) {
  return (
    <section aria-label="Where notes are kept" className="rounded-lg border border-border bg-bg">
      <div className="flex flex-col gap-0.5 px-5 pt-3">
        <h3 className="text-sm font-semibold text-text-primary">Where notes are kept</h3>
        <p className="text-xs text-text-tertiary">
          One place at a time. Switching offers to copy your notes; the originals stay where they
          are.
        </p>
      </div>
      <div role="radiogroup" aria-label="Where notes are kept" className="flex flex-col gap-2 p-3">
        {MEMORY_PROVIDER_OPTIONS.map((option) => {
          const checked = option.choice === props.shown
          return (
            <Button
              key={option.choice}
              variant="unstyled"
              role="radio"
              aria-checked={checked}
              aria-disabled={props.pending || undefined}
              className={cn(
                'flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors',
                checked ? 'border-accent/50 bg-accent/5' : 'border-border hover:bg-bg-hover',
              )}
              onClick={() => {
                if (!props.pending) props.onChoose(option.choice)
              }}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 size-3.5 shrink-0 rounded-full border',
                  checked ? 'border-4 border-accent' : 'border-border-light',
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2 text-sm text-text-primary">
                  {option.name}
                  {option.choice === props.active ? (
                    <span className="rounded-full border border-border px-2 text-xs text-text-secondary">
                      In use
                    </span>
                  ) : null}
                </span>
                <span className="text-xs text-text-tertiary">{option.description}</span>
              </span>
            </Button>
          )
        })}
      </div>
    </section>
  )
}
