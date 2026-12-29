import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { CheckCircle2, CircleDashed, CirclePause, MinusCircle, XCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  type CheckGroupId,
  checkGroupOfCheck,
  checkStatusNote,
  checkTiming,
} from '../model/change-request-check-groups'
import { RerunCheckButton, useCheckRerun } from './ChangeRequestCheckRerun'
import { WriteError } from './change-request-write-parts'
import { type InspectorContext, linkSiteName, ProviderLinkButton } from './inspector-links'

/* One check of the Checks tab: its state, name, marks, summary and the controls that act on it. */

const GROUP_ICON: Readonly<
  Record<CheckGroupId, { readonly Icon: typeof XCircle; readonly tone: string }>
> = {
  failed: { Icon: XCircle, tone: 'text-error' },
  waiting: { Icon: CirclePause, tone: 'text-warning' },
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

export interface RowProps {
  readonly url: string
  readonly context: InspectorContext
  readonly now: number
  readonly log: CheckLogSlot | undefined
  readonly paneId: string
  /** The host re-runs checks: a completed check offers Re-run. */
  readonly rerun: boolean
  /** Why the host did not re-run a check that Re-run failed selected, by check id. */
  readonly notRerun: ReadonlyMap<string, string>
}

/** Required, and the status a group does not name, with how long the check took. */
function CheckMarks({ check, now }: { readonly check: ChangeRequestCheck; readonly now: number }) {
  const timing = checkTiming(check, now)
  const note = checkStatusNote(check.status)
  if (check.required !== true && !note && !timing) return null
  return (
    <span className="flex h-6 shrink-0 items-center gap-2">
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

/**
 * The log slot a row offers. A check whose log the host does not keep (`hasLog`) offers none. A
 * row held for a re-run has the replaced run's id, so it offers no Log, and is not marked as the
 * open one: ChecksWithLog closes the log open on it.
 */
function logOf(check: ChangeRequestCheck, log: CheckLogSlot | undefined) {
  return check.heldForRerun === true || check.hasLog === false ? undefined : log
}

/**
 * A completed check the host can re-run offers Re-run: the host re-runs checks, and this one is
 * not one it copied from elsewhere (`rerunnable`).
 */
export function offersRerun(check: ChangeRequestCheck, hostReruns: boolean) {
  const group = checkGroupOfCheck(check)
  return (
    hostReruns &&
    check.rerunnable !== false &&
    group !== 'running' &&
    group !== 'waiting' &&
    group !== 'skipped'
  )
}

/** The refusal the row says: of its own re-run, else the host's reason from Re-run failed. */
function refusalOf(own: string | null, notRerun: ReadonlyMap<string, string>, id: string) {
  return own ?? notRerun.get(id) ?? null
}

export function CheckRow({
  check,
  row,
}: {
  readonly check: ChangeRequestCheck
  readonly row: RowProps
}) {
  const { url, context, now, log, paneId, rerun } = row
  const group = checkGroupOfCheck(check)
  const rerunWrite = useCheckRerun(url)
  const refusal = refusalOf(rerunWrite.error, row.notRerun, check.id)
  const { Icon, tone } = GROUP_ICON[group]
  // A failed check's summary is why it failed, so it is shown whole; the others' are one line.
  const description = check.description?.trim() ?? ''
  const rowLog = logOf(check, log)
  return (
    <li
      className={cn(
        'flex min-w-0 gap-2 px-4 py-1.5 @container/check',
        rowLog?.openId === check.id && 'bg-bg-hover',
      )}
    >
      <Icon className={cn('mt-1 size-3.5 shrink-0', tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          {/*
           * The name takes two lines at most, the whole of it in its title, so checks that differ
           * only at the end ("(1/2)", "(2/2)") read apart; the controls stay on its first line.
           * On a narrow row the marks go under the name, which gets the width beside the controls.
           */}
          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2">
            <span
              className="line-clamp-2 min-w-24 flex-1 py-0.5 text-sm break-words text-text-primary @max-lg/check:basis-full"
              title={check.name}
            >
              {check.name}
            </span>
            <CheckMarks check={check} now={now} />
          </div>
          {rowLog ? <LogToggle check={check} log={rowLog} paneId={paneId} /> : null}
          {offersRerun(check, rerun) ? <RerunCheckButton check={check} rerun={rerunWrite} /> : null}
          {check.url ? (
            <ProviderLinkButton
              ownerKey={context.ownerKey}
              url={check.url}
              label={`Open “${check.name}” on ${linkSiteName(context.provider, url, check.url)}`}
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
        {refusal === null ? null : <WriteError message={refusal} />}
      </div>
    </li>
  )
}
