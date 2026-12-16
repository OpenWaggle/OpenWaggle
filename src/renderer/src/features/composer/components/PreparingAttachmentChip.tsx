import { TIME_UNIT } from '@shared/constants/time'
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatElapsed } from '@/shared/lib/format'
import type { PreparingComposerAttachment } from '../state/composer-activity-store'

const TENTHS_PER_SECOND = 10
/** How often the elapsed time moves on: a tenth of a second, the precision it is shown at. */
const ELAPSED_TICK_MS = TIME_UNIT.MILLISECONDS_PER_SECOND / TENTHS_PER_SECOND

/** "0.4s" and "12.3s" under a minute, then "1m 5s": the time a slow attachment has taken. */
function formatPreparingTime(ms: number) {
  if (ms >= TIME_UNIT.ONE_MINUTE_MS) return formatElapsed(ms)
  return `${(ms / TIME_UNIT.MILLISECONDS_PER_SECOND).toFixed(1)}s`
}

/** Milliseconds since `startedAt`, re-read on a short tick while the chip is mounted. */
function useElapsedSince(startedAt: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ELAPSED_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return Math.max(0, now - startedAt)
}

/**
 * An attachment the Host is still preparing: its name, how long it has taken, and a progress bar.
 * The Host reports no fraction done for a file or an image (an image's text is read with OCR, which
 * takes seconds), so the bar runs without a value and the elapsed time says how long it is taking.
 */
export function PreparingAttachmentChip({
  attachment,
}: {
  readonly attachment: PreparingComposerAttachment
}) {
  const elapsedMs = useElapsedSince(attachment.startedAt)
  const elapsed = formatPreparingTime(elapsedMs)

  // Laid out like the file chip that replaces it, so the composer does not jump when it lands.
  return (
    <div
      data-qa="preparing-attachment"
      className="relative inline-flex items-center gap-2 overflow-hidden rounded-lg border border-border bg-bg px-2.5 py-1.5 text-xs text-text-secondary"
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-bg-tertiary">
        <Loader2 className="size-4 animate-spin text-text-tertiary" aria-hidden="true" />
      </div>
      <div className="flex flex-col gap-0 overflow-hidden">
        <span className="max-w-45 truncate text-xs font-medium leading-tight text-text-primary">
          {attachment.name}
        </span>
        <span className="text-xs leading-tight tabular-nums text-text-tertiary">
          Attaching · {elapsed}
        </span>
      </div>
      <span
        role="progressbar"
        aria-label={`Attaching ${attachment.name}`}
        aria-valuetext={`${elapsed} elapsed`}
        className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-bg-tertiary"
      >
        <span className="attachment-progress-indeterminate block h-full w-1/3 rounded-full bg-accent" />
      </span>
    </div>
  )
}
