import { SessionId, type WorkingPath } from '@shared/types/brand'
import { GitPullRequest, RefreshCw, X } from 'lucide-react'
import { useState } from 'react'
import {
  providerSiteLabel,
  SourceControlAttentionNotice,
} from '@/features/session-summary/components'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { Button } from '@/shared/ui/Button'
import { RightPanelMaximizeButton } from '@/shared/ui/RightPanelMaximizeButton'
import type { InspectorTab } from '../model/inspector-tab'
import { ChangeRequestPanelContent } from './ChangeRequestPanelContent'
import { ChangeRequestWebsiteButton } from './ChangeRequestWebsiteButton'
import { providerName } from './inspector-links'
import { type InspectorMarkdown, InspectorMarkdownContext } from './inspector-markdown'
import {
  type ChangeRequestPanelController,
  useChangeRequestPanelController,
} from './use-change-request-panel-controller'

/** The request title, else the first remaining action (a still-failing load's Retry). */
const REQUEST_TITLE_SELECTOR = 'h3[tabindex="-1"], button'

interface ChangeRequestPanelProps {
  readonly sessionId: string | null
  readonly workingPath: WorkingPath | null
  readonly requestUrl: string | null
  readonly open: boolean
  readonly onClose: () => void
  readonly onSelectRequest: (url: string) => void
  readonly onOpenDiff: () => void
  /** Renders comments' Markdown; the loader in `index.tsx` passes it (`inspector-markdown.tsx`). */
  readonly markdown: InspectorMarkdown
}

/**
 * Where the Change request watch toggle mounts (`ChangeRequestWatchToggle`, built separately for
 * #702 pull request 3). It takes the Session and the request's canonical URL.
 */
function ChangeRequestWatchToggleSlot(_slot: {
  readonly sessionId: string | null
  readonly requestUrl: string | null
}) {
  return null
}

function ChangeRequestPanelHeader({
  controller,
  sessionId,
  onClose,
}: {
  readonly controller: ChangeRequestPanelController
  readonly sessionId: string | null
  readonly onClose: () => void
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
      <GitPullRequest className="size-4 shrink-0 text-text-tertiary" aria-hidden="true" />
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
        {controller.snapshot?.provider.id === 'gitlab' ? 'Merge request' : 'Pull request'}
      </h2>
      <ChangeRequestWatchToggleSlot sessionId={sessionId} requestUrl={controller.requestUrl} />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Refresh change request"
        disabled={!controller.bound}
        aria-disabled={!controller.bound || controller.query.isFetching}
        onClick={controller.refresh}
      >
        <RefreshCw className="size-4" aria-hidden="true" />
      </Button>
      <RightPanelMaximizeButton />
      <Button variant="ghost" size="icon-sm" aria-label="Close change request" onClick={onClose}>
        <X className="size-4" aria-hidden="true" />
      </Button>
    </header>
  )
}

function ChangeRequestPanelFailure({
  controller,
}: {
  readonly controller: ChangeRequestPanelController
}) {
  const result = controller.result
  const attention = result && !result.ok ? result.attention : undefined
  const refetch = () => void controller.query.refetch()
  if (attention) {
    return (
      <div className="p-4">
        <SourceControlAttentionNotice
          label="Change request inspector setup"
          attention={attention}
          terminal={controller.terminal}
          websiteUrl={controller.requestUrl}
          onRecheck={controller.recheckSourceControl}
        />
      </div>
    )
  }
  return (
    <div className="space-y-3 p-4 text-sm">
      <p role="alert" className="text-error-text">
        {result?.ok === false ? result.message : 'Could not load this request.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={refetch}>
          Retry
        </Button>
        {controller.requestUrl ? (
          <ChangeRequestWebsiteButton
            ownerKey={controller.ownerKey}
            url={controller.requestUrl}
            label={providerSiteLabel(null, controller.requestUrl)}
          />
        ) : null}
      </div>
    </div>
  )
}

/** A request the Session links on a host OpenWaggle has no driver for: only its address. */
function PlainLinkBody({ ownerKey, url }: { readonly ownerKey: string; readonly url: string }) {
  return (
    <div className="space-y-3 p-4 text-sm">
      <p className="text-text-secondary">
        OpenWaggle cannot read requests on this host, so the Session keeps this one as a link.
      </p>
      <p className="break-all font-mono text-xs text-text-tertiary">{url}</p>
      {/* Its host is no known provider, whatever its path looks like, so the label names the host. */}
      <ChangeRequestWebsiteButton
        ownerKey={ownerKey}
        url={url}
        label={`Open on ${providerName(null, url)}`}
      />
    </div>
  )
}

interface BodyProps {
  readonly controller: ChangeRequestPanelController
  readonly plainLink: boolean
  readonly tab: InspectorTab
  readonly onTabChange: (tab: InspectorTab) => void
  readonly onSelectRequest: (url: string) => void
  readonly onOpenDiff: () => void
}

function ChangeRequestPanelBody({ controller, plainLink, ...content }: BodyProps) {
  if (plainLink && controller.requestUrl) {
    return <PlainLinkBody ownerKey={controller.ownerKey} url={controller.requestUrl} />
  }
  if (!controller.bound) {
    return (
      <p className="p-4 text-sm text-text-tertiary">
        This request is not bound to the opened Session.
      </p>
    )
  }
  if (controller.query.isLoading) {
    return (
      <output aria-live="polite" className="p-4 text-sm text-text-tertiary">
        Loading request…
      </output>
    )
  }
  if (!controller.result?.ok) {
    return <ChangeRequestPanelFailure controller={controller} />
  }
  return <ChangeRequestPanelContent controller={controller} {...content} />
}

/** Whether the Session links this URL as a plain link, which no driver can read. */
function useIsPlainLink(sessionId: string | null, requestUrl: string | null) {
  const { requests } = useSessionLinkedChangeRequests(sessionId ? SessionId(sessionId) : null)
  return requests.some((request) => request.url === requestUrl && request.provider === null)
}

type BoundPanelProps = ChangeRequestPanelProps & {
  readonly tab: InspectorTab
  readonly onTabChange: (tab: InspectorTab) => void
}

function BoundChangeRequestPanel({ onClose, ...props }: BoundPanelProps) {
  const plainLink = useIsPlainLink(props.sessionId, props.requestUrl)
  const controller = useChangeRequestPanelController({
    sessionId: props.sessionId,
    workingPath: props.workingPath,
    requestUrl: props.requestUrl,
    open: props.open,
    plainLink,
  })
  // A source-control fix replaces the focused notice with the request itself.
  const bodyFocus = useFocusHandoff<HTMLDivElement>({ target: REQUEST_TITLE_SELECTOR })
  return (
    <section className="flex size-full min-h-0 flex-col bg-diff-bg" aria-label="Change request">
      <ChangeRequestPanelHeader
        controller={controller}
        sessionId={props.sessionId}
        onClose={onClose}
      />
      <div ref={bodyFocus} className="flex min-h-0 flex-1 flex-col">
        <ChangeRequestPanelBody
          controller={controller}
          plainLink={plainLink}
          tab={props.tab}
          onTabChange={props.onTabChange}
          onSelectRequest={props.onSelectRequest}
          onOpenDiff={props.onOpenDiff}
        />
      </div>
    </section>
  )
}

/**
 * The Change request inspector. The tab chosen for each request is kept while the panel stays
 * mounted, so switching requests and back returns to it.
 */
export function ChangeRequestPanel(props: ChangeRequestPanelProps) {
  const [tabs, setTabs] = useState<ReadonlyMap<string, InspectorTab>>(() => new Map())
  const identity = JSON.stringify([props.sessionId, props.workingPath, props.requestUrl])
  const tabKey = props.requestUrl ?? ''
  return (
    <InspectorMarkdownContext value={props.markdown}>
      <BoundChangeRequestPanel
        key={identity}
        {...props}
        tab={tabs.get(tabKey) ?? 'overview'}
        onTabChange={(tab) => setTabs(new Map([...tabs, [tabKey, tab]]))}
      />
    </InspectorMarkdownContext>
  )
}
