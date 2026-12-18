import { TIME_UNIT } from '@shared/constants/time'
import { ExtensionAgentLoopSurface } from '@/features/extensions'
import { cn } from '@/shared/lib/cn'
import { formatElapsed } from '@/shared/lib/format'
import type { ChatRow } from '../lib/types-chat-row'
import type { ChatRowRenderContext } from './ChatRowRenderContext'

type StatusChatRow = Extract<ChatRow, { readonly type: 'phase-indicator' | 'retry-status' }>

type StatusDetail = NonNullable<
  Extract<ChatRow, { readonly type: 'phase-indicator' }>['details']
>[number]

const NO_DETAILS: readonly StatusDetail[] = []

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

function retryLabel(row: Extract<StatusChatRow, { readonly type: 'retry-status' }>) {
  // Pi's own retry waits a minute at most; a longer wait is for a usage limit to reset (ADR 0091).
  if (row.delayMs > TIME_UNIT.ONE_MINUTE_MS) {
    return `Waiting for the usage limit to reset, retrying in ${formatElapsed(row.delayMs)}…`
  }
  const seconds = Math.ceil(row.delayMs / TIME_UNIT.MILLISECONDS_PER_SECOND)
  if (row.rateLimitedBy !== undefined) {
    // Attempt 0: another Run on the connection was told to wait, and this one waits with it.
    const action = row.attempt > 0 ? 'retrying in' : 'continuing in'
    return `Rate limited by ${row.rateLimitedBy}, ${action} ${String(seconds)} s…`
  }
  return `Retrying (${String(row.attempt)}/${String(row.maxAttempts)}) in ${String(seconds)}s…`
}

export function StatusRow({
  row,
  extensions,
}: {
  readonly row: StatusChatRow
  readonly extensions: ChatRowRenderContext['extensions']
}) {
  const isRetry = row.type === 'retry-status'
  const label = isRetry
    ? retryLabel(row)
    : row.elapsedMs > 0
      ? `${row.label} for ${formatElapsed(row.elapsedMs)}`
      : `${row.label}...`

  return (
    <ExtensionAgentLoopSurface
      fallback={
        <CoreStatusIndicator
          text={label}
          details={row.type === 'phase-indicator' ? (row.details ?? NO_DETAILS) : NO_DETAILS}
          separated={
            !isRetry &&
            row.type === 'phase-indicator' &&
            row.label !== 'Thinking' &&
            row.label !== 'Finishing' &&
            row.label !== 'Starting session'
          }
        />
      }
      input={{
        surface: 'status',
        status: isRetry
          ? { label, tone: 'warning' }
          : {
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
