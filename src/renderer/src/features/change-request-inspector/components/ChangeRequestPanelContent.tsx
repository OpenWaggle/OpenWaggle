import type {
  ChangeRequestState,
  SourceControlProviderId,
  VcsChangeRequestDetails,
} from '@shared/types/git'
import { changeRequestNumberText } from '@shared/utils/source-control-presentation'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { cn } from '@/shared/lib/cn'
import { Select } from '@/shared/ui/Select'
import { headBranchLabel } from '../model/head-branch'
import type { InspectorTab } from '../model/inspector-tab'
import { ChangeRequestChecksPane } from './ChangeRequestChecksPane'
import { ChangeRequestInspectorTabs } from './ChangeRequestInspectorTabs'
import { ChangeRequestMergeControls } from './ChangeRequestMergeControls'
import { ChangeRequestOverviewTab } from './ChangeRequestOverviewTab'
import { InspectorConversation } from './InspectorConversation'
import type { InspectorContext } from './inspector-links'
import { useChangeRequestDetail } from '@/queries/change-request-page-sections'
import { useChangeRequestAbilities } from './use-change-request-abilities'
import type { ChangeRequestPanelController } from './use-change-request-panel-controller'
import type { InspectorUnlink } from './use-inspector-unlink'

/** The head branch of the request the inspector shows, with a fork's owner once its detail says. */
function useHeadBranchLabel(details: VcsChangeRequestDetails) {
  const { outcome } = useChangeRequestDetail(details.url)
  return outcome?.ok === true ? headBranchLabel(outcome.value.detail) : details.headRef
}

const STATE_PRESENTATION: Readonly<
  Record<
    ChangeRequestState,
    { readonly label: string; readonly tone: string; readonly Icon: typeof GitMerge }
  >
> = {
  open: { label: 'Open', tone: 'text-success', Icon: GitPullRequest },
  draft: { label: 'Draft', tone: 'text-neutral', Icon: GitPullRequestDraft },
  merged: { label: 'Merged', tone: 'text-review', Icon: GitMerge },
  closed: { label: 'Closed', tone: 'text-error-text', Icon: GitPullRequestClosed },
}

/** The checks with their logs where the host keeps them, as the Pull requests page shows them. */
function InspectorChecks({
  url,
  context,
}: {
  readonly url: string
  readonly context: InspectorContext
}) {
  const { checkLogs } = useChangeRequestAbilities(url)
  return <ChangeRequestChecksPane url={url} context={context} logs={checkLogs} />
}

function RequestSelection({
  controller,
  onSelectRequest,
}: {
  readonly controller: ChangeRequestPanelController
  readonly onSelectRequest: (url: string) => void
}) {
  if (!controller.selected || controller.requests.length <= 1) return null
  return (
    <label className="mb-3 block text-xs text-text-tertiary" htmlFor="change-request-selection">
      This Session’s requests
      <Select
        id="change-request-selection"
        selectSize="xs"
        className="mt-1 block w-full"
        value={controller.selected.url}
        onChange={(event) => onSelectRequest(event.target.value)}
      >
        {controller.requests.map((request) => (
          <option key={request.url} value={request.url}>
            {request.title}
          </option>
        ))}
      </Select>
    </label>
  )
}

/** `!12` on GitLab, `#12` elsewhere; a reference that is no number as the host gave it. */
function referenceText(provider: SourceControlProviderId | null, reference: string) {
  const number = Number(reference)
  return Number.isInteger(number) ? changeRequestNumberText(provider, number) : reference
}

function RequestIdentity({
  details,
  provider,
  account,
}: {
  readonly details: VcsChangeRequestDetails
  readonly provider: SourceControlProviderId | null
  readonly account: string | null
}) {
  const state = STATE_PRESENTATION[details.state]
  const branches = `${useHeadBranchLabel(details)} → ${details.baseRef}`
  return (
    <>
      <h3
        tabIndex={-1}
        title={details.title}
        className="line-clamp-3 break-words text-sm font-semibold leading-snug text-text-primary focus:outline-none"
      >
        {details.title}
      </h3>
      <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-tertiary">
        <span className={cn('inline-flex shrink-0 items-center gap-1 font-medium', state.tone)}>
          <state.Icon className="size-3.5" aria-hidden="true" />
          {state.label}
        </span>
        <span className="shrink-0 font-mono">{referenceText(provider, details.reference)}</span>
        <span className="min-w-0 max-w-full truncate font-mono" title={branches}>
          {branches}
        </span>
      </p>
      {account ? <p className="mt-1 text-xs text-text-tertiary">via @{account}</p> : null}
    </>
  )
}

export function ChangeRequestPanelContent({
  controller,
  tab,
  onTabChange,
  onSelectRequest,
  onOpenDiff,
  unlink,
}: {
  readonly controller: ChangeRequestPanelController
  readonly tab: InspectorTab
  readonly onTabChange: (tab: InspectorTab) => void
  readonly onSelectRequest: (url: string) => void
  readonly onOpenDiff: () => void
  /** "Unlink from session" for a request the Session links; null for any other. */
  readonly unlink: InspectorUnlink | null
}) {
  const selected = controller.selected
  if (!selected) return null
  const context: InspectorContext = {
    ownerKey: controller.ownerKey,
    provider: controller.snapshot?.provider.id ?? null,
    terminal: controller.terminal,
    onRecheck: controller.recheckSourceControl,
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-4 pt-3 pb-3">
        <RequestSelection controller={controller} onSelectRequest={onSelectRequest} />
        <RequestIdentity
          details={selected}
          provider={context.provider}
          account={controller.snapshot?.account ?? null}
        />
      </div>
      <ChangeRequestInspectorTabs
        url={selected.url}
        details={selected}
        selected={tab}
        onSelect={onTabChange}
        renderTab={(shown) => {
          if (shown === 'checks') {
            return <InspectorChecks url={selected.url} context={context} />
          }
          if (shown === 'conversation') {
            return (
              <InspectorConversation
                url={selected.url}
                context={context}
                sessionId={controller.sessionId}
              />
            )
          }
          return (
            <ChangeRequestOverviewTab
              url={selected.url}
              details={selected}
              context={context}
              currentRef={controller.snapshot?.currentRef ?? null}
              mergeControls={(verdictId) => (
                <ChangeRequestMergeControls
                  controller={controller}
                  verdictId={verdictId}
                  unlink={unlink}
                />
              )}
              onOpenDiff={onOpenDiff}
            />
          )
        }}
      />
    </div>
  )
}
