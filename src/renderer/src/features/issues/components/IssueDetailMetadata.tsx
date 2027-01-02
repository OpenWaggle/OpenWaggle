import type { IssueLinkedSession, IssuePageDetail } from '@shared/types/issue-page'
import type { IssueStateReason } from '@shared/types/issue-tracker'
import { useNavigate } from '@tanstack/react-router'
import { CheckCircle2, ChevronDown, CircleDot, CircleSlash, MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { useIssueWrite } from '@/queries/issue-page-writes'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { validHexColor } from '../lib/issue-presentation'
import { IssueAssigneePicker } from './IssueAssigneePicker'
import { IssueLabelPicker } from './IssueLabelPicker'
import { IssueFixedByRow } from './IssueFixedByRow'
import { IssueSessionLinkPicker } from './IssueSessionLinkPicker'

export function IssueStateAction({ page }: { readonly page: IssuePageDetail }) {
  const { detail, capabilities, permissions } = page
  const { write, pending } = useIssueWrite(detail.url)
  const [menuOpen, setMenuOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canChange = capabilities.editState && (permissions?.canEditState ?? true)
  if (!canChange) return null

  async function setState(nextState: 'open' | 'closed', reason?: Exclude<IssueStateReason, null>) {
    if (pending) return
    setMenuOpen(false)
    setError(null)
    const result = await write({
      action: 'set-state',
      state: nextState,
      ...(reason === undefined ? {} : { stateReason: reason }),
    })
    if (result.status !== 'done' && result.status !== 'cancelled') {
      setError(result.message)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {detail.state === 'closed' ? (
        <Button
          variant="secondary"
          size="xs"
          disabled={pending}
          leftIcon={<CircleDot aria-hidden="true" className="size-3.5 text-success" />}
          onClick={() => void setState('open', capabilities.stateReasons ? 'reopened' : undefined)}
        >
          {pending ? 'Reopening…' : 'Reopen issue'}
        </Button>
      ) : capabilities.stateReasons ? (
        <Popover
          open={menuOpen}
          onOpenChange={setMenuOpen}
          placement="bottom-end"
          role="menu"
          ariaLabel="Close issue options"
          className="min-w-48 py-1"
          trigger={
            <Button
              variant="secondary"
              size="xs"
              disabled={pending}
              leftIcon={<CheckCircle2 aria-hidden="true" className="size-3.5 text-review" />}
              rightIcon={<ChevronDown aria-hidden="true" className="size-3" />}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              {pending ? 'Closing…' : 'Close issue'}
            </Button>
          }
        >
          <Button
            variant="row"
            size="xs"
            radius="none"
            role="menuitem"
            onClick={() => void setState('closed', 'completed')}
            className="min-h-8 gap-2 px-3"
          >
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-review" />
            <span>Close as completed</span>
          </Button>
          <Button
            variant="row"
            size="xs"
            radius="none"
            role="menuitem"
            onClick={() => void setState('closed', 'not-planned')}
            className="min-h-8 gap-2 px-3"
          >
            <CircleSlash aria-hidden="true" className="size-3.5 shrink-0 text-neutral" />
            <span>Close as not planned</span>
          </Button>
        </Popover>
      ) : (
        <Button
          variant="secondary"
          size="xs"
          disabled={pending}
          leftIcon={<CheckCircle2 aria-hidden="true" className="size-3.5 text-review" />}
          onClick={() => void setState('closed')}
        >
          {pending ? 'Closing…' : 'Close issue'}
        </Button>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-error-text">
          {error}
        </p>
      )}
    </div>
  )
}

function IssueLabelsRow({ page }: { readonly page: IssuePageDetail }) {
  const { detail, capabilities, permissions } = page
  if (!capabilities.labels && detail.labels.length === 0) return null
  const canEditLabels = capabilities.labels && (permissions?.canEditLabels ?? true)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="shrink-0 text-text-tertiary">Labels</span>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {detail.labels.length === 0 ? (
          <span className="text-text-muted">None</span>
        ) : (
          detail.labels.map((label) => {
            const swatch = validHexColor(label.color)
            return (
              <span
                key={label.name}
                title={label.description ?? label.name}
                className="inline-flex max-w-44 items-center gap-1 truncate rounded-full border border-border-light bg-bg-secondary px-2 py-0.5 text-xs text-text-secondary"
              >
                {swatch === null ? null : (
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full border border-border"
                    style={{ backgroundColor: swatch }}
                  />
                )}
                <span className="min-w-0 truncate">{label.name}</span>
              </span>
            )
          })
        )}
      </div>
      {canEditLabels ? <IssueLabelPicker url={detail.url} labels={detail.labels} /> : null}
    </div>
  )
}

function IssueAssigneesRow({ page }: { readonly page: IssuePageDetail }) {
  const { detail, capabilities, permissions } = page
  if (!capabilities.assignees && detail.assignees.length === 0) return null
  const canEditAssignees = capabilities.assignees && (permissions?.canEditAssignees ?? true)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="shrink-0 text-text-tertiary">
        {detail.assignees.length === 1 ? 'Assignee' : 'Assignees'}
      </span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {detail.assignees.length === 0 ? (
          <span className="text-text-muted">Unassigned</span>
        ) : (
          detail.assignees.map((person) => (
            <span
              key={person.login}
              title={person.name ? `${person.name} (${person.login})` : person.login}
              className="font-medium text-text-secondary"
            >
              {person.login}
            </span>
          ))
        )}
      </div>
      {canEditAssignees ? (
        <IssueAssigneePicker url={detail.url} assignees={detail.assignees} />
      ) : null}
    </div>
  )
}

export function IssueMetadataStrip({
  page,
  linked,
}: {
  readonly page: IssuePageDetail
  readonly linked: readonly IssueLinkedSession[]
}) {
  const navigate = useNavigate()
  const { detail } = page

  // Assignee, Labels and Sessions on one wrapping line, as the design draws them.
  return (
    <div className="mt-2.5 flex flex-col gap-1.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
        <IssueAssigneesRow page={page} />
        <IssueLabelsRow page={page} />
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="shrink-0 text-text-tertiary">Sessions</span>
          {linked.length === 0 ? (
            <span className="text-text-muted">none yet</span>
          ) : (
            <span className="sr-only">{linked.length} linked</span>
          )}
          {linked.map((session) => (
            <Button
              key={session.sessionId}
              variant="secondary"
              size="xs"
              title={`Open ${session.title}`}
              leftIcon={<MessagesSquare aria-hidden="true" className="size-3 text-accent" />}
              onClick={() =>
                void navigate({
                  to: '/sessions/$sessionId',
                  params: { sessionId: String(session.sessionId) },
                })
              }
              className="h-6 max-w-48"
            >
              <span className="min-w-0 truncate">{session.title}</span>
            </Button>
          ))}
          <IssueSessionLinkPicker url={detail.url} projectPath={page.projectPath} linked={linked} />
        </div>
      </div>
      <IssueFixedByRow fixedBy={detail.fixedBy ?? []} />
    </div>
  )
}
