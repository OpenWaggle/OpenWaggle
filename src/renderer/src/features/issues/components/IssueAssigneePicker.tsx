import type { IssueAuthor } from '@shared/types/issue-tracker'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useIssueAssigneeCandidates } from '@/queries/issue-page'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { cn } from '@/shared/lib/cn'
import { Checkbox } from '@/shared/ui/Checkbox'
import { IssueCandidatePickerShell, IssueEditPopover } from './IssueCandidatePicker'

function AssigneePickerOptions({
  url,
  assignedLogins,
}: {
  readonly url: string
  readonly assignedLogins: ReadonlySet<string>
}) {
  const { outcome } = useIssueAssigneeCandidates(url, true)
  const { write } = useIssueWrite(url)
  const [filter, setFilter] = useState('')
  const [pendingLogins, setPendingLogins] = useState<ReadonlySet<string>>(() => new Set())
  const [failure, setFailure] = useState<string | null>(null)

  async function toggleAssignee(login: string) {
    const assigned = !assignedLogins.has(login)
    setPendingLogins((prev) => new Set([...prev, login]))
    setFailure(null)
    try {
      const result = await write({ action: 'set-assignees', assignees: [login], assigned })
      if (result.status !== 'done' && result.status !== 'cancelled') setFailure(result.message)
    } finally {
      setPendingLogins((prev) => {
        const next = new Set(prev)
        next.delete(login)
        return next
      })
    }
  }

  const wanted = filter.trim().toLowerCase()
  const candidates = outcome?.ok === true ? outcome.value.items : []
  const shown = candidates.filter(
    (person) =>
      person.login.toLowerCase().includes(wanted) ||
      (person.name?.toLowerCase().includes(wanted) ?? false),
  )

  return (
    <IssueCandidatePickerShell
      labels={{
        ariaLabel: 'Assignee options',
        filterLabel: 'Filter assignees',
        loadingLabel: 'Loading assignees…',
        emptyLabel: 'No assignable users found.',
        noMatchLabel: `No assignee matches “${filter.trim()}”.`,
        listLabel: 'Assignees',
      }}
      outcome={outcome}
      filterText={filter}
      onFilterChange={setFilter}
      items={shown}
      failure={failure}
      renderItem={(person) => {
        const checked = assignedLogins.has(person.login)
        const busy = pendingLogins.has(person.login)
        return (
          <li key={person.login}>
            <label
              title={person.name ? `${person.name} (${person.login})` : person.login}
              className={cn(
                'flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 py-1 text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                busy ? 'cursor-progress' : 'cursor-pointer',
              )}
            >
              <Checkbox
                checked={checked}
                aria-disabled={busy}
                onChange={() => {
                  if (!busy) void toggleAssignee(person.login)
                }}
              />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-text-primary">{person.login}</span>
                {person.name ? (
                  <span className="ml-1 text-text-tertiary">{person.name}</span>
                ) : null}
              </span>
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

export function IssueAssigneePicker({
  url,
  assignees,
}: {
  readonly url: string
  readonly assignees: readonly IssueAuthor[]
}) {
  const assignedLogins = new Set(assignees.map((person) => person.login))
  return (
    <IssueEditPopover label="Edit assignees">
      {() => <AssigneePickerOptions url={url} assignedLogins={assignedLogins} />}
    </IssueEditPopover>
  )
}
