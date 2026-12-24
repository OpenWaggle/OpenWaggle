import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { useChangeRequestChecks } from '@/queries/change-request-reads'
import { changeRequestQueryKeys } from '@/queries/linked-change-request-keys'
import { useNow } from '@/shared/hooks/useNow'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  CHECK_GROUP_LABEL,
  type CheckGroupId,
  checkGroupOf,
  checkStatusNote,
  checkTiming,
  groupChecks,
} from '../model/change-request-check-groups'
import { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
import {
  type InspectorContext,
  ProviderLinkButton,
  providerName,
  TabReading,
  TruncatedNote,
} from './inspector-links'

const HEAD_DISPLAY_LENGTH = 12

const GROUP_ICON: Readonly<
  Record<CheckGroupId, { readonly Icon: typeof XCircle; readonly tone: string }>
> = {
  failed: { Icon: XCircle, tone: 'text-error' },
  running: { Icon: CircleDashed, tone: 'text-warning' },
  passed: { Icon: CheckCircle2, tone: 'text-success' },
  skipped: { Icon: MinusCircle, tone: 'text-text-tertiary' },
}

/**
 * A check's log beside the list (the Pull requests page): which check's log is open, how to open
 * or close one, and its viewer. The inspector passes none and shows no Log button.
 */
export interface CheckLogSlot {
  readonly openId: string | null
  readonly onToggle: (check: ChangeRequestCheck) => void
  readonly render: (check: ChangeRequestCheck, paneId: string) => ReactNode
}

/** Marks a check's Log button with the check's id, so the log's Close can give it focus back. */
export const CHECK_LOG_TOGGLE_ATTRIBUTE = 'data-check-log-toggle'

function LogToggle({
  check,
  log,
  paneId,
}: {
  readonly check: ChangeRequestCheck
  readonly log: CheckLogSlot
  readonly paneId: string
}) {
  const open = log.openId === check.id
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-pressed={open}
      aria-controls={open ? paneId : undefined}
      aria-label={`Log of ${check.name}`}
      data-check-log-toggle={check.id}
      className={open ? 'bg-bg-hover text-text-primary' : undefined}
      onClick={() => log.onToggle(check)}
    >
      Log
    </Button>
  )
}

interface RowProps {
  readonly context: InspectorContext
  readonly site: string
  readonly now: number
  readonly log: CheckLogSlot | undefined
  readonly paneId: string
}

/** Required, and the status a group does not name, with how long the check took. */
function CheckMarks({ check, now }: { readonly check: ChangeRequestCheck; readonly now: number }) {
  const timing = checkTiming(check, now)
  const note = checkStatusNote(check.status)
  if (check.required !== true && !note && !timing) return null
  return (
    <span className="flex shrink-0 items-center gap-2">
      {check.required === true ? (
        <span className="rounded border border-border px-1 text-xs text-text-tertiary">
          Required
        </span>
      ) : null}
      {note || timing ? (
        <span className="text-xs tabular-nums text-text-tertiary" title={timing?.title}>
          {[note, timing?.label].filter(Boolean).join(' · ')}
        </span>
      ) : null}
    </span>
  )
}

function CheckRow({
  check,
  context,
  site,
  now,
  log,
  paneId,
}: RowProps & { readonly check: ChangeRequestCheck }) {
  const group = checkGroupOf(check.status)
  const { Icon, tone } = GROUP_ICON[group]
  // A failed check's summary is why it failed, so it is shown whole; the others' are one line.
  const description = check.description?.trim() ?? ''
  return (
    <li className={cn('flex min-w-0 gap-2 px-4 py-1.5', log?.openId === check.id && 'bg-bg-hover')}>
      <Icon className={cn('mt-1 size-3.5 shrink-0', tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          {/* The name keeps 6rem; in a narrow pane the marks wrap below it, not over it. */}
          <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="min-w-24 flex-1 truncate text-sm text-text-primary" title={check.name}>
              {check.name}
            </span>
            <CheckMarks check={check} now={now} />
          </div>
          {log ? <LogToggle check={check} log={log} paneId={paneId} /> : null}
          {check.url ? (
            <ProviderLinkButton
              ownerKey={context.ownerKey}
              url={check.url}
              label={`Open “${check.name}” on ${site}`}
            />
          ) : null}
        </div>
        {description.length > 0 ? (
          <p
            className={cn(
              'text-xs text-text-secondary',
              group === 'failed' ? 'whitespace-pre-wrap break-words' : 'truncate',
            )}
            title={group === 'failed' ? undefined : description}
          >
            {description}
          </p>
        ) : null}
      </div>
    </li>
  )
}

/**
 * The list beside the open log: side by side in a wide container, the log under the list in a
 * narrow one. The list keeps its own scroll, so opening a log moves no check.
 */
function ChecksWithLog({
  list,
  log,
  checks,
  paneId,
}: {
  readonly list: ReactNode
  readonly log: CheckLogSlot
  readonly checks: readonly ChangeRequestCheck[]
  readonly paneId: string
}) {
  const open = checks.find((check) => check.id === log.openId) ?? null
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col @3xl:flex-row">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">{list}</div>
      {open === null ? null : (
        <div
          id={paneId}
          className="flex h-1/2 min-h-0 min-w-0 shrink-0 flex-col border-t border-border @3xl:h-auto @3xl:w-1/2 @3xl:border-t-0 @3xl:border-l"
        >
          {log.render(open, paneId)}
        </div>
      )}
    </div>
  )
}

/**
 * Every check on the request's head, failed first. Takes its width from its container, so the
 * same body serves the narrow inspector and a wide page. With `log` (the Pull requests page), a
 * check's log opens beside the list, and the body fills its container and scrolls the list itself.
 */
export function ChangeRequestChecksTab({
  url,
  context,
  log,
}: {
  readonly url: string
  readonly context: InspectorContext
  readonly log?: CheckLogSlot
}) {
  const { outcome, refreshing, readAt } = useChangeRequestChecks(url)
  const queryClient = useQueryClient()
  const idPrefix = useId()
  const now = useNow()
  const retry = () =>
    void queryClient.invalidateQueries({
      queryKey: changeRequestQueryKeys.changeRequestChecks(url),
    })
  if (outcome === null) return <TabReading>Reading checks…</TabReading>
  if (!outcome.ok) {
    return (
      <ChangeRequestReadFailure
        failure={outcome}
        subject="checks"
        url={url}
        context={context}
        readAt={readAt}
        now={now}
        onRetry={retry}
      />
    )
  }
  const { checks, headCommit, truncated } = outcome.value
  const site = providerName(context.provider, url)
  const paneId = `${idPrefix}-log`
  const list = (
    <div className="pb-3">
      <p className="flex min-h-8 items-center gap-1 px-4 text-xs text-text-tertiary">
        <span className="truncate">
          {headCommit ? `On ${headCommit.slice(0, HEAD_DISPLAY_LENGTH)}` : 'On the head commit'}
        </span>
        <output aria-live="polite" className="ml-auto shrink-0">
          {refreshing ? 'Updating…' : ''}
        </output>
      </p>
      {truncated === true ? <TruncatedNote context={context} url={url} what="checks" /> : null}
      {checks.length === 0 ? (
        <p className="px-4 py-2 text-sm text-text-tertiary">No checks ran on this commit.</p>
      ) : (
        groupChecks(checks).map((group) => (
          <section key={group.id} aria-labelledby={`${idPrefix}-${group.id}`}>
            <h3
              id={`${idPrefix}-${group.id}`}
              className="sticky top-0 z-10 border-y border-border bg-diff-bg px-4 py-1.5 text-xs font-semibold text-text-secondary"
            >
              {CHECK_GROUP_LABEL[group.id]} · {group.checks.length}
            </h3>
            <ul className="py-1">
              {group.checks.map((check) => (
                <CheckRow
                  key={check.id}
                  check={check}
                  context={context}
                  site={site}
                  now={now}
                  log={log}
                  paneId={paneId}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
  if (log === undefined) return list
  return <ChecksWithLog list={list} log={log} checks={checks} paneId={paneId} />
}
