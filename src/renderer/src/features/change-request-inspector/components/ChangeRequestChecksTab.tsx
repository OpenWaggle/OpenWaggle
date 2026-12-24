import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, CircleDashed, MinusCircle, XCircle } from 'lucide-react'
import { useId } from 'react'
import { useChangeRequestChecks } from '@/queries/change-request-reads'
import { changeRequestQueryKeys } from '@/queries/linked-change-request-keys'
import { useNow } from '@/shared/hooks/useNow'
import { cn } from '@/shared/lib/cn'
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

function CheckRow({
  check,
  context,
  site,
  now,
}: {
  readonly check: ChangeRequestCheck
  readonly context: InspectorContext
  readonly site: string
  readonly now: number
}) {
  const group = checkGroupOf(check.status)
  const { Icon, tone } = GROUP_ICON[group]
  const timing = checkTiming(check, now)
  const note = checkStatusNote(check.status)
  // A failed check's summary is why it failed, so it is shown whole; the others' are one line.
  const description = check.description?.trim() ?? ''
  return (
    <li className="flex min-w-0 gap-2 px-4 py-1.5">
      <Icon className={cn('mt-1 size-3.5 shrink-0', tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          {/* The name keeps 6rem; in a narrow pane the marks wrap below it, not over it. */}
          <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="min-w-24 flex-1 truncate text-sm text-text-primary" title={check.name}>
              {check.name}
            </span>
            {check.required === true || note || timing ? (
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
            ) : null}
          </div>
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
 * Every check on the request's head, failed first. Takes its width from its container, so the
 * same body serves the narrow inspector and a wide page.
 */
export function ChangeRequestChecksTab({
  url,
  context,
}: {
  readonly url: string
  readonly context: InspectorContext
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
  return (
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
                <CheckRow key={check.id} check={check} context={context} site={site} now={now} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
