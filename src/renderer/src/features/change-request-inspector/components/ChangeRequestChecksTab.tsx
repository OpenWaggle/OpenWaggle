import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId } from 'react'
import { useChangeRequestChecks } from '@/queries/change-request-reads'
import { changeRequestQueryKeys } from '@/queries/linked-change-request-keys'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { useNow } from '@/shared/hooks/useNow'
import { CHECK_GROUP_LABEL, checkGroupOf, groupChecks } from '../model/change-request-check-groups'
import { RerunFailedButton, useCheckRerun } from './ChangeRequestCheckRerun'
import { type CheckLogSlot, CheckRow, offersRerun } from './ChangeRequestCheckRow'
import { ChangeRequestReadFailure } from './ChangeRequestReadFailure'
import { WorkflowApprovalBar } from './ChangeRequestWorkflowApproval'
import { WriteError } from './change-request-write-parts'
import { type InspectorContext, TabReading, TruncatedNote } from './inspector-links'
import { useChangeRequestAbilities } from './use-change-request-abilities'

const HEAD_DISPLAY_LENGTH = 12

/**
 * The loaded list. A control that goes with what it did (Approve and run once no run waits, Re-run
 * failed once none failed) would drop focus to the page; it goes to the first group's heading.
 */
function ChecksList({ children }: { readonly children: ReactNode }) {
  const ref = useFocusHandoff<HTMLDivElement>({ target: '[data-checks-group-heading]' })
  return (
    <div ref={ref} className="pb-3">
      {children}
    </div>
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
  // A log open when its check is re-run closes: the row's id is the replaced run's.
  const open =
    checks.find((check) => check.id === log.openId && check.heldForRerun !== true) ?? null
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
 * same body serves the narrow inspector and a wide page. With `log`, a check's log opens beside
 * the list, and the body fills its container and scrolls the list itself. Where the host re-runs
 * checks, the head's failed ones re-run together and each completed one on its own.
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
  const { rerunChecks, approveWorkflowRuns } = useChangeRequestAbilities(url)
  const rerunFailed = useCheckRerun(url)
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
  const paneId = `${idPrefix}-log`
  const row = { url, context, now, log, paneId, rerun: rerunChecks, notRerun: rerunFailed.notRerun }
  const failedIds = checks
    .filter((check) => checkGroupOf(check.status) === 'failed' && offersRerun(check, rerunChecks))
    .map((c) => c.id)
  const list = (
    <ChecksList>
      <p className="flex min-h-8 items-center gap-1 px-4 text-xs text-text-tertiary">
        <span className="truncate">
          {headCommit ? `On ${headCommit.slice(0, HEAD_DISPLAY_LENGTH)}` : 'On the head commit'}
        </span>
        <output aria-live="polite" className="ml-auto shrink-0">
          {refreshing ? 'Updating…' : ''}
        </output>
        {rerunChecks && failedIds.length > 0 ? (
          <RerunFailedButton failedIds={failedIds} rerun={rerunFailed} />
        ) : null}
      </p>
      {rerunFailed.error === null ? null : (
        <div className="px-4 pb-2">
          <WriteError message={rerunFailed.error} />
        </div>
      )}
      <WorkflowApprovalBar
        url={url}
        checks={checks}
        headCommit={headCommit}
        canApprove={approveWorkflowRuns}
      />
      {truncated === true ? <TruncatedNote context={context} url={url} what="checks" /> : null}
      {checks.length === 0 ? (
        <p className="px-4 py-2 text-sm text-text-tertiary">No checks ran on this commit.</p>
      ) : (
        groupChecks(checks).map((group) => (
          <section key={group.id} aria-labelledby={`${idPrefix}-${group.id}`}>
            <h3
              id={`${idPrefix}-${group.id}`}
              data-checks-group-heading=""
              tabIndex={-1}
              className="sticky top-0 z-10 border-y border-border bg-diff-bg px-4 py-1.5 text-xs font-semibold text-text-secondary"
            >
              {CHECK_GROUP_LABEL[group.id]} · {group.checks.length}
            </h3>
            <ul className="py-1">
              {group.checks.map((check) => (
                <CheckRow key={check.id} check={check} row={row} />
              ))}
            </ul>
          </section>
        ))
      )}
    </ChecksList>
  )
  if (log === undefined) return list
  return <ChecksWithLog list={list} log={log} checks={checks} paneId={paneId} />
}
