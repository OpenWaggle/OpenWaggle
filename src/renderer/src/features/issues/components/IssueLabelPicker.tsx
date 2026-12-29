import type { IssueLabel } from '@shared/types/issue-tracker'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useIssueLabelCandidates } from '@/queries/issue-page'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { cn } from '@/shared/lib/cn'
import { Checkbox } from '@/shared/ui/Checkbox'
import { validHexColor } from '../lib/issue-presentation'
import { IssueCandidatePickerShell, IssueEditPopover } from './IssueCandidatePicker'

function LabelPickerOptions({
  url,
  appliedNames,
}: {
  readonly url: string
  readonly appliedNames: ReadonlySet<string>
}) {
  const { outcome } = useIssueLabelCandidates(url, true)
  const { write } = useIssueWrite(url)
  const [filter, setFilter] = useState('')
  const [pendingNames, setPendingNames] = useState<ReadonlySet<string>>(() => new Set())
  const [failure, setFailure] = useState<string | null>(null)

  async function toggleLabel(label: IssueLabel) {
    const applied = !appliedNames.has(label.name)
    setPendingNames((prev) => new Set([...prev, label.name]))
    setFailure(null)
    try {
      const result = await write({ action: 'set-labels', labels: [label.name], applied })
      if (result.status !== 'done' && result.status !== 'cancelled') setFailure(result.message)
    } finally {
      setPendingNames((prev) => {
        const next = new Set(prev)
        next.delete(label.name)
        return next
      })
    }
  }

  const wanted = filter.trim().toLowerCase()
  const candidates = outcome?.ok === true ? outcome.value.items : []
  const shown = candidates.filter((label) => label.name.toLowerCase().includes(wanted))

  return (
    <IssueCandidatePickerShell
      labels={{
        ariaLabel: 'Label options',
        filterLabel: 'Filter labels',
        loadingLabel: 'Loading labels…',
        emptyLabel: 'This repository has no labels.',
        noMatchLabel: `No label matches “${filter.trim()}”.`,
        listLabel: 'Labels',
      }}
      outcome={outcome}
      filterText={filter}
      onFilterChange={setFilter}
      items={shown}
      failure={failure}
      renderItem={(label) => {
        const checked = appliedNames.has(label.name)
        const busy = pendingNames.has(label.name)
        const swatch = validHexColor(label.color)
        return (
          <li key={label.name}>
            <label
              title={label.description ?? label.name}
              className={cn(
                'flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                busy ? 'cursor-progress' : 'cursor-pointer',
              )}
            >
              <Checkbox
                checked={checked}
                aria-disabled={busy}
                onChange={() => {
                  if (!busy) void toggleLabel(label)
                }}
              />
              {swatch === null ? null : (
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full border border-border"
                  style={{ backgroundColor: swatch }}
                />
              )}
              <span className="min-w-0 flex-1 truncate">{label.name}</span>
              {busy ? (
                <Loader2
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin text-text-tertiary motion-reduce:animate-none"
                />
              ) : null}
            </label>
          </li>
        )
      }}
    />
  )
}

export function IssueLabelPicker({
  url,
  labels,
}: {
  readonly url: string
  readonly labels: readonly IssueLabel[]
}) {
  const appliedNames = new Set(labels.map((label) => label.name))
  return (
    <IssueEditPopover label="Edit labels">
      {() => <LabelPickerOptions url={url} appliedNames={appliedNames} />}
    </IssueEditPopover>
  )
}
