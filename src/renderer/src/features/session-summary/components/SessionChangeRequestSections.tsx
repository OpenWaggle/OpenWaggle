import type { GitStatusSummary, VcsStatus } from '@shared/types/git'
import { getChangeRequestTerminology } from '@shared/utils/source-control-presentation'
import { GitPullRequest } from 'lucide-react'
import { effectiveChangeRequestAttention } from '../model/change-request-attention'
import { sessionHostCapabilities } from '../model/session-host-capabilities'
import { SessionSummaryRow } from './SessionSummaryPrimitives'
import { SourceControlAttentionNotice } from './SourceControlAttentionNotice'
import type { SourceControlSessionTerminal } from './use-source-control-attention-actions'

type RemoteVcsState = 'loading' | 'loaded' | 'error' | 'unavailable'

function requestCreationDisabledReason(
  gitStatus: GitStatusSummary | null,
  vcsStatus: VcsStatus,
  requestLabel: string,
) {
  if (vcsStatus.refName === null) {
    return `Create or check out a branch before creating a ${requestLabel}.`
  }
  const detailedStatusPending =
    vcsStatus.defaultRef != null &&
    vcsStatus.refName === vcsStatus.defaultRef &&
    vcsStatus.hasWorkingTreeChanges &&
    gitStatus === null
  return detailedStatusPending
    ? `Waiting for local change details before creating a ${requestLabel}.`
    : undefined
}

export function ChangeRequestSummaryRow({
  gitStatus,
  vcsStatus,
  remoteVcsState,
  terminal,
  onCreate,
  onRefresh,
  onRecheckSourceControl,
}: {
  readonly gitStatus: GitStatusSummary | null
  readonly vcsStatus: VcsStatus | null
  readonly remoteVcsState: RemoteVcsState
  readonly terminal: SourceControlSessionTerminal | null
  readonly onCreate: () => void
  readonly onRefresh: () => void
  /** Drops the Host's cached source-control answers, then re-reads VCS status. */
  readonly onRecheckSourceControl: () => Promise<void>
}) {
  // The branch's request is a Linked change request: its row is in the section below.
  if (vcsStatus?.changeRequest) return null
  const attention = effectiveChangeRequestAttention(vcsStatus ?? null)
  if (attention) {
    return (
      <SourceControlAttentionNotice
        label="Change request setup"
        attention={attention}
        terminal={terminal}
        websiteUrl={vcsStatus?.sourceControlRepositoryUrl ?? null}
        onRecheck={onRecheckSourceControl}
      />
    )
  }
  if (!vcsStatus?.sourceControlProvider) return null
  return (
    <ChangeRequestStatusRow
      gitStatus={gitStatus}
      vcsStatus={vcsStatus}
      remoteVcsState={remoteVcsState}
      onCreate={onCreate}
      onRefresh={onRefresh}
    />
  )
}

/**
 * Create, retry, or still-checking: the row once no request and no attention is known. A host that
 * cannot create a request from OpenWaggle gets no Create row.
 */
function ChangeRequestStatusRow({
  gitStatus,
  vcsStatus,
  remoteVcsState,
  onCreate,
  onRefresh,
}: {
  readonly gitStatus: GitStatusSummary | null
  readonly vcsStatus: VcsStatus
  readonly remoteVcsState: RemoteVcsState
  readonly onCreate: () => void
  readonly onRefresh: () => void
}) {
  const terminology = getChangeRequestTerminology(vcsStatus.sourceControlProvider?.id)
  if (remoteVcsState === 'loaded') {
    if (sessionHostCapabilities(vcsStatus)?.create === false) return null
    const disabledReason = requestCreationDisabledReason(gitStatus, vcsStatus, terminology.singular)
    return (
      <SessionSummaryRow
        icon={<GitPullRequest className="size-4" />}
        label={`Create ${terminology.shortLabel}`}
        {...(disabledReason === undefined ? {} : { disabledReason })}
        onClick={onCreate}
      />
    )
  }
  if (remoteVcsState === 'error') {
    return (
      <SessionSummaryRow
        icon={<GitPullRequest className="size-4" />}
        label={`Retry ${terminology.shortLabel} status`}
        onClick={onRefresh}
      />
    )
  }
  const checking = remoteVcsState === 'loading'
  return (
    <SessionSummaryRow
      icon={<GitPullRequest className="size-4" />}
      label={
        checking
          ? `Checking ${terminology.shortLabel} status…`
          : `${terminology.shortLabel} status unavailable`
      }
      disabledReason={
        checking
          ? `Checking for an existing ${terminology.singular}.`
          : `Existing ${terminology.singular} status is unavailable.`
      }
      onClick={onRefresh}
    />
  )
}
