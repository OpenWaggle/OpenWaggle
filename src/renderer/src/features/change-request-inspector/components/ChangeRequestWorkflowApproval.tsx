import type { ChangeRequestCheck } from '@shared/types/change-request-hosted'
import { CirclePause } from 'lucide-react'
import { useState } from 'react'
import { useChangeRequestWrite } from '@/queries/change-request-page-writes'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import {
  PENDING_CONTROL_CLASS,
  WriteError,
  writeFailureMessage,
} from './change-request-write-parts'

/*
 * The head's workflow runs that wait for a maintainer's approval, and Approve and run where the
 * host can approve them. The desktop app asks the person first, in a dialog that starts on Cancel
 * and names whose code the runs would run. Only a person approves: the agent has no such tool.
 */

/** The checks that are workflow runs waiting for a maintainer's approval. */
function waitingApprovals(checks: readonly ChangeRequestCheck[]) {
  return checks.filter(
    (check) => check.status === 'pending' && check.waitingOn?.kind === 'workflow-approval',
  )
}

function useWorkflowApproval(url: string) {
  const { write, pending } = useChangeRequestWrite(url)
  const [error, setError] = useState<string | null>(null)
  const approve = async (headCommit: string) => {
    if (pending) return
    setError(null)
    const result = await write({ action: 'approve-workflow-runs', expectedHeadCommit: headCommit })
    setError(writeFailureMessage(result))
  }
  return { approve, pending, error }
}

function sentenceOf(count: number) {
  return count === 1
    ? "1 workflow run waits for a maintainer's approval."
    : `${String(count)} workflow runs wait for a maintainer's approval.`
}

/**
 * Says how many runs wait, and offers Approve and run when the host can approve them and the
 * checks named their head. Nothing when no run waits.
 */
export function WorkflowApprovalBar({
  url,
  checks,
  headCommit,
  canApprove,
}: {
  readonly url: string
  readonly checks: readonly ChangeRequestCheck[]
  readonly headCommit: string | null
  readonly canApprove: boolean
}) {
  const approval = useWorkflowApproval(url)
  const count = waitingApprovals(checks).length
  if (count === 0) return null
  return (
    <div className="px-4 pb-2">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border bg-bg-secondary px-2.5 py-1.5">
        <CirclePause className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-xs text-text-secondary">{sentenceOf(count)}</p>
        {canApprove && headCommit !== null ? (
          <Button
            variant="secondary"
            size="xs"
            aria-disabled={approval.pending}
            className={cn('shrink-0', PENDING_CONTROL_CLASS)}
            onClick={() => void approval.approve(headCommit)}
          >
            {approval.pending ? 'Approving…' : 'Approve and run'}
          </Button>
        ) : null}
      </div>
      {approval.error === null ? null : <WriteError message={approval.error} />}
    </div>
  )
}
