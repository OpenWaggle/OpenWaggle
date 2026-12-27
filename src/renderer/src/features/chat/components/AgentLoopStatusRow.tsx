import { TIME_UNIT } from '@shared/constants/time'
import { useEffect, useState } from 'react'
import { ExtensionAgentLoopSurface } from '@/features/extensions'
import { cn } from '@/shared/lib/cn'
import { formatElapsed } from '@/shared/lib/format'
import { retryStatusLabel } from '../lib/chat-status-row-model'
import type { ChatRow, RetryWait } from '../lib/types-chat-row'
import type { ChatRowRenderContext } from './ChatRowRenderContext'

type StatusChatRow = Extract<ChatRow, { readonly type: 'phase-indicator' | 'retry-status' }>

type StatusDetail = NonNullable<
  Extract<ChatRow, { readonly type: 'phase-indicator' }>['details']
>[number]

const NO_DETAILS: readonly StatusDetail[] = []
const RETRY_TICK_MS = TIME_UNIT.MILLISECONDS_PER_SECOND

function CoreStatusIndicator({
  text,
  details,
  separated,
}: {
  readonly text: string
  readonly details: readonly StatusDetail[]
  readonly separated: boolean
}) {
  return (
    <div className={cn('pb-2 pt-1', separated && 'border-b border-border')}>
      <div className="flex h-6 min-w-0 items-baseline px-1 text-sm leading-relaxed text-text-tertiary tabular-nums">
        <span className="truncate">{text}</span>
      </div>
      {details.length > 0 ? (
        <ul aria-label="Extension status" className="grid gap-0.5 px-1">
          {details.map((detail) => (
            <li
              key={detail.key}
              className="truncate text-xs text-text-tertiary"
              title={detail.text}
            >
              {detail.text}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function StatusRow({
  row,
  extensions,
}: {
  readonly row: StatusChatRow
  readonly extensions: ChatRowRenderContext['extensions']
}) {
  if (row.type === 'retry-status') return <RetryStatusRow wait={row.wait} extensions={extensions} />
  const label =
    row.elapsedMs > 0 ? `${row.label} for ${formatElapsed(row.elapsedMs)}` : `${row.label}...`

  return (
    <ExtensionAgentLoopSurface
      fallback={
        <CoreStatusIndicator
          text={label}
          details={row.details ?? NO_DETAILS}
          separated={
            row.label !== 'Thinking' &&
            row.label !== 'Finishing' &&
            row.label !== 'Starting session'
          }
        />
      }
      input={{
        surface: 'status',
        status: {
          label: `${row.label}...`,
          ...(row.elapsedMs > 0 ? { detail: formatElapsed(row.elapsedMs) } : {}),
          tone: 'running',
        },
      }}
      projectPaths={extensions.projectPaths}
      registry={extensions.registry}
    />
  )
}

/** The time, re-read every second while `ticking`: one interval, only while a retry row is shown. */
function useRetryClock(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return undefined
    const timer = setInterval(() => setNow(Date.now()), RETRY_TICK_MS)
    return () => clearInterval(timer)
  }, [ticking])
  return now
}

/**
 * A retry's wait, counting down to its end (#735). A usage-limit wait names its clock time instead,
 * so it does not tick.
 */
function RetryStatusRow({
  wait,
  extensions,
}: {
  readonly wait: RetryWait
  readonly extensions: ChatRowRenderContext['extensions']
}) {
  const now = useRetryClock(wait.retriesAt === undefined)
  const label = retryStatusLabel(wait, now)
  return (
    <ExtensionAgentLoopSurface
      fallback={<CoreStatusIndicator text={label} details={NO_DETAILS} separated={false} />}
      input={{ surface: 'status', status: { label, tone: 'warning' } }}
      projectPaths={extensions.projectPaths}
      registry={extensions.registry}
    />
  )
}
