import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import { Loader2, Pencil } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { TextInput } from '@/shared/ui/TextInput'

interface CandidateOutcome<T> {
  readonly ok: true
  readonly value: { readonly items: readonly T[] }
}

type IssueCandidateReadOutcome<T> = CandidateOutcome<T> | ChangeRequestFailure | null

export interface IssueCandidatePickerLabels {
  readonly ariaLabel: string
  readonly filterLabel: string
  readonly loadingLabel: string
  readonly emptyLabel: string
  readonly noMatchLabel: string
  readonly listLabel: string
}

export function IssueCandidatePickerShell<T>({
  labels,
  outcome,
  filterText,
  onFilterChange,
  items,
  failure,
  renderItem,
}: {
  readonly labels: IssueCandidatePickerLabels
  readonly outcome: IssueCandidateReadOutcome<T>
  readonly filterText: string
  readonly onFilterChange: (value: string) => void
  readonly items: readonly T[]
  readonly failure: string | null
  readonly renderItem: (item: T) => ReactNode
}) {
  const totalCount = outcome?.ok === true ? outcome.value.items.length : 0

  return (
    <div aria-label={labels.ariaLabel} className="flex max-h-80 w-72 max-w-full flex-col">
      <div className="shrink-0 border-b border-border-light p-1.5">
        <TextInput
          inputSize="sm"
          aria-label={labels.filterLabel}
          placeholder={labels.filterLabel}
          value={filterText}
          spellCheck={false}
          onChange={(event) => onFilterChange(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {outcome === null ? (
          <output
            aria-live="polite"
            className="flex items-center gap-2 px-2 py-2 text-xs text-text-tertiary"
          >
            <Loader2
              aria-hidden="true"
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
            {labels.loadingLabel}
          </output>
        ) : null}
        {outcome !== null && !outcome.ok ? (
          <p className="px-2 py-2 text-xs break-words text-error-text">{outcome.message}</p>
        ) : null}
        {outcome?.ok === true && totalCount === 0 ? (
          <p className="px-2 py-2 text-xs text-text-tertiary">{labels.emptyLabel}</p>
        ) : null}
        {totalCount > 0 && items.length === 0 ? (
          <p className="px-2 py-2 text-xs text-text-tertiary">{labels.noMatchLabel}</p>
        ) : null}
        {items.length > 0 ? <ul aria-label={labels.listLabel}>{items.map(renderItem)}</ul> : null}
      </div>
      {failure === null ? null : (
        <p
          role="alert"
          className="shrink-0 border-t border-border-light px-2.5 py-2 text-xs break-words text-error-text"
        >
          {failure}
        </p>
      )}
    </div>
  )
}

export function IssueEditPopover({
  label,
  children,
}: {
  readonly label: string
  readonly children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      role="dialog"
      escapeClipping
      ariaLabel={label}
      trigger={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          title={label}
          onClick={() => setOpen(!open)}
          className="-my-0.5"
        >
          <Pencil className="size-3" aria-hidden="true" />
        </Button>
      }
    >
      {open ? children(() => setOpen(false)) : null}
    </Popover>
  )
}
