import type { ChangeRequestOutcome } from '@shared/types/change-request-driver'
import { Loader2, Pencil } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Checkbox } from '@/shared/ui/Checkbox'
import { TextInput } from '@/shared/ui/TextInput'

/* The pieces the header's label and reviewer pickers share (story 40). */

const SKELETON_ROWS = ['w-28', 'w-20', 'w-32', 'w-24'] as const

/** The pencil at the end of a header row that opens its picker. */
export function PickerButton({
  label,
  onClick,
}: {
  readonly label: string
  readonly onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="-my-0.5"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Pencil className="size-3.5" aria-hidden="true" />
    </Button>
  )
}

/**
 * Up and Down move between the filter and the options, as a list of choices reads. An option is a
 * checkbox, or a button marked `data-picker-row`.
 */
export function moveBetweenFields(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const panel = event.currentTarget.closest('[data-picker-panel]')
  const fields = [...(panel?.querySelectorAll<HTMLElement>('input, [data-picker-row]') ?? [])]
  const current = fields.indexOf(event.currentTarget)
  const next = event.key === 'ArrowDown' ? current + 1 : current - 1
  const target = fields[Math.min(Math.max(next, 0), fields.length - 1)]
  event.preventDefault()
  target?.focus()
}

/**
 * A picker's body: a filter field on top, its options in a scrolling list, and the sentence of a
 * write that did not go through at the bottom.
 */
export function PickerPanel({
  filter,
  failure,
  children,
}: {
  readonly filter: {
    readonly label: string
    readonly value: string
    readonly onChange: (value: string) => void
  }
  readonly failure: string | null
  readonly children: ReactNode
}) {
  return (
    <div className="flex max-h-80 w-72 max-w-full flex-col" data-picker-panel>
      <div className="shrink-0 border-b border-border-light p-1.5">
        <TextInput
          inputSize="sm"
          aria-label={filter.label}
          placeholder={filter.label}
          value={filter.value}
          spellCheck={false}
          onKeyDown={moveBetweenFields}
          onChange={(event) => filter.onChange(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">{children}</div>
      {failure === null ? null : (
        <p
          role="alert"
          className="shrink-0 break-words border-t border-border-light px-2.5 py-2 text-xs text-error-text"
        >
          {failure}
        </p>
      )}
    </div>
  )
}

/** One choice: checked when it applies, busy while its write runs. */
export function PickerOption({
  checked,
  pending,
  onToggle,
  title,
  children,
}: {
  readonly checked: boolean
  readonly pending: boolean
  readonly onToggle: () => void
  readonly title: string
  readonly children: ReactNode
}) {
  return (
    <li>
      <label
        title={title}
        className={cn(
          'flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
          pending ? 'cursor-progress' : 'cursor-pointer',
        )}
      >
        {/* Busy, not disabled: a disabled box would drop the focus it holds. */}
        <Checkbox
          checked={checked}
          aria-disabled={pending}
          onKeyDown={moveBetweenFields}
          onChange={() => {
            if (!pending) onToggle()
          }}
        />
        {children}
        {pending ? (
          <Loader2
            className="size-3.5 shrink-0 animate-spin text-text-tertiary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : null}
      </label>
    </li>
  )
}

/** A quiet sentence in place of the options: none yet, none match, or why they did not load. */
export function PickerNote({
  children,
  tone = 'quiet',
}: {
  readonly children: ReactNode
  readonly tone?: 'quiet' | 'error'
}) {
  return (
    <p
      className={cn(
        'break-words px-2 py-2 text-xs',
        tone === 'error' ? 'text-error-text' : 'text-text-tertiary',
      )}
    >
      {children}
    </p>
  )
}

/** Rows the size of the options, while they load, so the panel does not jump. */
export function PickerSkeleton({ label }: { readonly label: string }) {
  return (
    <div role="status" aria-label={label}>
      {SKELETON_ROWS.map((width) => (
        <div key={width} className="flex min-h-8 items-center gap-2 px-2" aria-hidden="true">
          <span className="size-3.5 shrink-0 rounded bg-bg-hover" />
          <span
            className={cn(
              'h-2.5 animate-pulse rounded bg-bg-hover motion-reduce:animate-none',
              width,
            )}
          />
        </div>
      ))}
    </div>
  )
}

/** Keeps a set's other members and adds or drops one, for per-option busy state. */
export function withMember(set: ReadonlySet<string>, member: string, present: boolean) {
  const next = new Set(set)
  if (present) next.add(member)
  else next.delete(member)
  return next
}

/**
 * What stands in place of the options while they load, when they did not load, or when there are
 * none; nothing once there are some.
 */
export function PickerReadState({
  outcome,
  loading,
  empty,
}: {
  readonly outcome: ChangeRequestOutcome<{ readonly candidates: readonly unknown[] }> | null
  readonly loading: string
  readonly empty: string
}) {
  if (outcome === null) return <PickerSkeleton label={loading} />
  if (!outcome.ok) return <PickerNote tone="error">{outcome.message}</PickerNote>
  if (outcome.value.candidates.length === 0) return <PickerNote>{empty}</PickerNote>
  return null
}
