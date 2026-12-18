import type { MemoryProviderChoice } from '@shared/types/memory'
import { type FocusEvent, type KeyboardEvent, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { radioTargetIndex } from '@/shared/ui/SegmentedRadioGroup'
import { MEMORY_PROVIDER_OPTIONS } from './memory-provider-options'

/**
 * "Where notes are kept" (#622 decisions 5 and 24): one option per provider, the one in use marked.
 * `shown` is the option whose setup the page shows, which may not be in use yet. A radio group
 * with one tab stop: arrow keys, Home and End only move focus, and Space, Enter or a click
 * chooses, because choosing another place opens the switch dialog (maintainer's decision). The
 * tab stop follows focus and returns to the checked option when focus leaves the group. While
 * `pending` the options stay focusable but choose nothing.
 */
export function MemoryProviderPicker(props: {
  readonly active: MemoryProviderChoice
  readonly shown: MemoryProviderChoice
  readonly pending: boolean
  readonly onChoose: (choice: MemoryProviderChoice) => void
}) {
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
  // The option arrow keys moved focus to; null while focus is outside the group.
  const [focused, setFocused] = useState<number | null>(null)
  const checkedIndex = MEMORY_PROVIDER_OPTIONS.findIndex((option) => option.choice === props.shown)
  const tabStop = focused ?? Math.max(checkedIndex, 0)

  function choose(index: number) {
    const option = MEMORY_PROVIDER_OPTIONS[index]
    if (option === undefined || props.pending) return
    props.onChoose(option.choice)
  }

  /** Space and Enter press the focused option's button, which chooses it on click. */
  function onKeyDown(event: KeyboardEvent, index: number) {
    const next = radioTargetIndex(event.key, index, MEMORY_PROVIDER_OPTIONS.length)
    if (next === null) return
    event.preventDefault()
    setFocused(next)
    optionRefs.current[next]?.focus()
  }

  function onBlur(event: FocusEvent) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null)
  }

  return (
    <section aria-label="Where notes are kept" className="rounded-lg border border-border bg-bg">
      <div className="flex flex-col gap-0.5 px-5 pt-3">
        <h3 className="text-sm font-semibold text-text-primary">Where notes are kept</h3>
        <p className="text-xs text-text-tertiary">
          One place at a time. Switching offers to copy your notes; the originals stay where they
          are.
        </p>
      </div>
      <div
        role="radiogroup"
        aria-label="Where notes are kept"
        aria-busy={props.pending || undefined}
        className="flex flex-col gap-2 p-3"
        onBlur={onBlur}
      >
        {MEMORY_PROVIDER_OPTIONS.map((option, index) => {
          const checked = option.choice === props.shown
          return (
            <Button
              key={option.choice}
              ref={(element) => {
                optionRefs.current[index] = element
              }}
              variant="unstyled"
              role="radio"
              aria-checked={checked}
              aria-disabled={props.pending || undefined}
              tabIndex={index === tabStop ? 0 : -1}
              className={cn(
                'flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors aria-disabled:cursor-progress',
                checked ? 'border-accent/50 bg-accent/5' : 'border-border hover:bg-bg-hover',
              )}
              onClick={() => {
                setFocused(index)
                choose(index)
              }}
              onKeyDown={(event) => onKeyDown(event, index)}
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
