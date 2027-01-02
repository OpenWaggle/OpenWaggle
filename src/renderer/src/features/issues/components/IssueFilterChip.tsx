import { ChevronDown, Plus, X } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'
import { ISSUE_FILTER_MAX_LENGTH } from '../lib/issue-filters'

const MAX_SUGGESTION_ITEMS = 6

/**
 * One chip for a filter, as the design draws them ("+ Repository", "+ Label", "+ Author",
 * "+ Assignee"): a quiet dashed chip with a plus while the filter is off, which opens its editor;
 * once a value is set a solid chip naming it, and a control that clears it.
 */
export function IssueFilterChipButton({
  name,
  value,
  open,
  onOpenChange,
  onClear,
  children,
}: {
  readonly name: string
  readonly value: string | null
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onClear: () => void
  readonly children: ReactNode
}) {
  const caption = value === null ? name : `${name}: ${value}`
  const trigger = useRef<HTMLButtonElement>(null)
  const was = useRef(open)
  // Closing the editor hands focus back to the chip that opened it, unless the person moved it.
  useEffect(() => {
    const closed = was.current && !open
    was.current = open
    const lost = document.activeElement === null || document.activeElement === document.body
    if (closed && lost) trigger.current?.focus()
  }, [open])
  return (
    <div
      data-filter-chip={name}
      className={cn(
        'inline-flex h-6 max-w-full min-w-0 items-center rounded-md border text-xs',
        value === null
          ? 'border-dashed border-border-light text-text-tertiary transition-colors hover:border-text-muted hover:text-text-secondary'
          : 'border-border-light bg-bg-hover text-text-primary',
      )}
    >
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        placement="bottom-start"
        role="dialog"
        ariaLabel={`Filter by ${name}`}
        className="w-64 p-2"
        trigger={
          <Button
            ref={trigger}
            variant="unstyled"
            title={caption}
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
            className={cn(
              'flex h-6 min-w-0 items-center gap-1 pl-2',
              value === null ? 'pr-2' : 'pr-1',
            )}
          >
            {value === null ? <Plus aria-hidden="true" className="size-3 shrink-0" /> : null}
            <span className="min-w-0 truncate">{caption}</span>
            {value === null ? null : (
              <ChevronDown aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
            )}
          </Button>
        }
      >
        {open ? children : null}
      </Popover>
      {value === null ? null : (
        <Button
          variant="unstyled"
          aria-label={`Clear the ${name} filter`}
          title={`Clear the ${name} filter`}
          onClick={onClear}
          className="flex h-6 shrink-0 items-center px-1.5 text-text-tertiary hover:text-text-primary"
        >
          <X aria-hidden="true" className="size-3" />
        </Button>
      )}
    </div>
  )
}

export function IssueFilterValueEditor({
  label,
  currentValue,
  suggestions,
  placeholder,
  normalize,
  onCommit,
}: {
  readonly label: string
  readonly currentValue: string | null
  readonly suggestions: readonly string[]
  readonly placeholder: string
  readonly normalize: (raw: string) => string | null
  readonly onCommit: (value: string | null) => void
}) {
  const [draft, setDraft] = useState(currentValue ?? '')
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  const errorId = `${inputId}-error`
  const needle = draft.trim().toLowerCase()
  const normalizedSuggestions = [
    ...new Set(
      suggestions
        .map((candidate) => normalize(candidate))
        .filter((candidate): candidate is string => candidate !== null),
    ),
  ]
  const filtered = normalizedSuggestions
    .filter((candidate) => candidate !== currentValue && candidate.toLowerCase().includes(needle))
    .slice(0, MAX_SUGGESTION_ITEMS)

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (draft.trim() === '') {
          setError(null)
          onCommit(null)
          return
        }
        const normalized = normalize(draft)
        if (normalized === null) {
          setError(`Enter a valid ${label.toLowerCase()}.`)
          return
        }
        setError(null)
        onCommit(normalized)
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-xs font-medium text-text-tertiary">
          {label}
        </label>
        <TextInput
          id={inputId}
          inputSize="sm"
          maxLength={ISSUE_FILTER_MAX_LENGTH}
          value={draft}
          placeholder={placeholder}
          aria-invalid={error !== null || undefined}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => {
            setDraft(event.target.value)
            if (error !== null) setError(null)
          }}
          className="text-xs"
        />
        {error === null ? null : (
          <p id={errorId} role="alert" className="text-xs text-error-text">
            {error}
          </p>
        )}
      </div>
      {filtered.length > 0 ? (
        <ul aria-label={`${label} suggestions`} className="flex flex-col gap-0.5">
          {filtered.map((candidate) => (
            <li key={candidate}>
              <Button
                variant="row"
                size="xs"
                title={candidate}
                onClick={() => onCommit(candidate)}
                className="min-h-7 px-2"
              >
                <span className="min-w-0 truncate">{candidate}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        {currentValue === null ? (
          <span />
        ) : (
          <Button variant="ghost" size="xs" onClick={() => onCommit(null)}>
            Clear
          </Button>
        )}
        <Button type="submit" variant="primary" size="xs" disabled={draft.trim() === ''}>
          Apply
        </Button>
      </div>
    </form>
  )
}
