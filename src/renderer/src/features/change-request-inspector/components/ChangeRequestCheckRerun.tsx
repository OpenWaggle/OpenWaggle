import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { RotateCw } from 'lucide-react'
import { useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { PENDING_CONTROL_CLASS, writeFailureMessage } from './change-request-write-parts'

/** One re-run control's write: `rerun(ids)`, whether it runs, and the host's refusal. */
export function useCheckRerun(url: string) {
  const { write, pending } = useChangeRequestWrite(url)
  const [error, setError] = useState<string | null>(null)
  const rerun = async (checkIds: readonly string[]) => {
    if (pending || checkIds.length === 0) return
    setError(null)
    const result = await write({ action: 'rerun-checks', checkIds: [...checkIds] })
    setError(writeFailureMessage(result))
  }
  return { rerun, pending, error }
}

type CheckRerun = ReturnType<typeof useCheckRerun>

/** Re-runs one completed check; it turns while the host takes the request. */
export function RerunCheckButton({
  check,
  rerun,
}: {
  readonly check: ChangeRequestCheck
  readonly rerun: CheckRerun
}) {
  const label = rerun.pending ? `Re-running ${check.name}` : `Re-run ${check.name}`
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-disabled={rerun.pending}
      title={label}
      className={cn('text-text-tertiary', PENDING_CONTROL_CLASS)}
      onClick={() => void rerun.rerun([check.id])}
    >
      <RotateCw className={cn('size-3.5', rerun.pending && 'animate-spin')} aria-hidden="true" />
    </Button>
  )
}

/** Re-runs every failed check of the head at once. */
export function RerunFailedButton({
  failedIds,
  rerun,
}: {
  readonly failedIds: readonly string[]
  readonly rerun: CheckRerun
}) {
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-disabled={rerun.pending}
      className={PENDING_CONTROL_CLASS}
      leftIcon={
        <RotateCw className={cn('size-3', rerun.pending && 'animate-spin')} aria-hidden="true" />
      }
      onClick={() => void rerun.rerun(failedIds)}
    >
      {rerun.pending ? 'Re-running…' : 'Re-run failed'}
    </Button>
  )
}
