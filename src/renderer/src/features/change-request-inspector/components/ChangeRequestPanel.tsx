import { SessionId, type WorkingPath } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { GitPullRequest, RefreshCw, X } from 'lucide-react'
import { useRef, useState } from 'react'
import {
  ChangeRequestWatchToggle,
  SourceControlAttentionNotice,
} from '@/features/session-summary/components'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useFocusHandoff } from '@/shared/hooks/useFocusHandoff'
import { Button } from '@/shared/ui/Button'
import { RightPanelMaximizeButton } from '@/shared/ui/RightPanelMaximizeButton'
import { retryTime } from '../model/change-request-time'
import {
  type InspectorFocusRequest,
  inspectorFocusTab,
  settleInspectorFocus,
  useInspectorFocusStore,
} from '../model/inspector-focus'
import type { InspectorTab } from '../model/inspector-tab'
import { ChangeRequestPanelContent } from './ChangeRequestPanelContent'
import { ChangeRequestWebsiteButton } from './ChangeRequestWebsiteButton'
import { InspectorFocusContext } from './inspector-focus-landing'
import { openOnLabel, providerName, providerOfUrl, requestNoun } from './inspector-links'
import { type InspectorMarkdown, InspectorMarkdownContext } from './inspector-markdown'
import { type InspectorUnlink, useInspectorUnlink } from './use-inspector-unlink'
import {
  type PendingTitleFocus,
  usePendingTitleFocus,
  useTitleFocusOnArrival,
} from './use-pending-title-focus'
import { useReadRateLimit } from './use-read-rate-limit'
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
  /** Renders comments' Markdown; the loader in the feature's `index.tsx` passes it (`inspector-markdown.tsx`). */
  readonly markdown: InspectorMarkdown
}

/**
 * The eye that starts and stops a Change request watch, for a request the Session links on a host
 * OpenWaggle has a driver for; nothing for any other.
 */
function ChangeRequestWatchToggleSlot({
  sessionId,
  linked,
}: {
  readonly sessionId: string | null
  readonly linked: LinkedChangeRequestView | null
}) {
  if (sessionId === null || linked?.provider == null) return null
  return <ChangeRequestWatchToggle request={linked} sessionId={SessionId(sessionId)} />
}

function ChangeRequestPanelHeader({
  controller,
  sessionId,
  linked,
  tab,
  onClose,
}: {
  readonly controller: ChangeRequestPanelController
  readonly sessionId: string | null
  readonly linked: LinkedChangeRequestView | null
  readonly tab: InspectorTab
  readonly onClose: () => void
}) {
  const url = controller.selected?.url ?? null
  const limitedUntil = useReadRateLimit(url, tab)
  const read = controller.snapshot?.provider.id ?? null
  // Before a detail is read, or when its read fails, the link's own address names the provider.
  const address = controller.selected?.url ?? controller.requestUrl
  const provider = read ?? (address === null ? null : providerOfUrl(address))
  // The site by the provider the Host read the request through, else by its address.
  const site = providerName(read, url ?? '')
  const noun = requestNoun(provider)
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
      <GitPullRequest className="size-4 shrink-0 text-text-tertiary" aria-hidden="true" />
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
        {`${noun.charAt(0).toUpperCase()}${noun.slice(1)}`}
      </h2>
      <ChangeRequestWatchToggleSlot sessionId={sessionId} linked={linked} />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Refresh change request"
        title={
          limitedUntil === null
            ? undefined
            : `${site} is limiting how often OpenWaggle reads. Refresh after ${retryTime(limitedUntil)}.`
        }
        disabled={!controller.bound}
        // A rate limit can start while focus is here: `disabled` would drop focus to the page.
        aria-disabled={!controller.bound || controller.query.isFetching || limitedUntil !== null}
        className={limitedUntil === null ? undefined : 'cursor-not-allowed opacity-50'}
        onClick={() => {
          if (limitedUntil === null) controller.refresh()
        }}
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
            label={openOnLabel(null, controller.requestUrl)}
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
      {/* No driver reads its host, so the label names the site its address says: the host. */}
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
  readonly unlink: InspectorUnlink | null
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

/** The key a request URL has among a Session's links, whatever form the URL came in. */
function linkKeyOf(url: string | null) {
  const identity = url === null ? null : linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

/** The Session's link of this request, or null when the Session does not link it. */
function useLinkedRequest(sessionId: string | null, requestUrl: string | null) {
  const { requests } = useSessionLinkedChangeRequests(sessionId ? SessionId(sessionId) : null)
  const key = linkKeyOf(requestUrl)
  return requests.find((request) => request.url === requestUrl || request.key === key) ?? null
}

type BoundPanelProps = ChangeRequestPanelProps & {
  readonly tab: InspectorTab
  readonly onTabChange: (tab: InspectorTab) => void
  /** Set when a switch from inside the panel should focus the next request's title. */
  readonly titleFocus: PendingTitleFocus
}

function BoundChangeRequestPanel({ onClose, titleFocus, ...props }: BoundPanelProps) {
  const linked = useLinkedRequest(props.sessionId, props.requestUrl)
  // A plain link: no driver reads its host, so nothing is read.
  const plainLink = linked?.provider === null
  const controller = useChangeRequestPanelController({
    sessionId: props.sessionId,
    workingPath: props.workingPath,
    requestUrl: props.requestUrl,
    open: props.open,
    plainLink,
  })
  const unlink = useInspectorUnlink({
    sessionId: props.sessionId,
    linked,
    panelOrder: controller.requests,
    onSelectRequest: (url) => {
      titleFocus.expect(url)
      props.onSelectRequest(url)
    },
    onClose,
  })
  const section = useRef<HTMLElement>(null)
  useTitleFocusOnArrival(section, props.requestUrl, titleFocus)
  // A source-control fix replaces the focused notice with the request itself.
  const bodyFocus = useFocusHandoff<HTMLDivElement>({ target: REQUEST_TITLE_SELECTOR })
  return (
    <section
      ref={section}
      className="flex size-full min-h-0 flex-col bg-diff-bg"
      aria-label="Change request"
    >
      <ChangeRequestPanelHeader
        controller={controller}
        sessionId={props.sessionId}
        linked={linked}
        tab={props.tab}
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
          unlink={unlink}
        />
      </div>
    </section>
  )
}

/** A place the inspector was asked to open at, while it shows that request for that Session. */
function usePendingFocus(sessionId: string | null, requestUrl: string | null) {
  const request = useInspectorFocusStore((state) => state.request)
  if (request === null || request.sessionId !== sessionId || request.url !== requestUrl) return null
  return request
}

/**
 * The Change request inspector. The tab chosen for each request in each Session is kept while the
 * panel stays mounted, so switching requests and back returns to it, and another Session that
 * links the same request keeps its own. Asked to open at a check's log or an unresolved thread
 * (`askInspectorFocus`), it shows that tab until the tab body reaches the place.
 */
export function ChangeRequestPanel(props: ChangeRequestPanelProps) {
  const [tabs, setTabs] = useState<ReadonlyMap<string, InspectorTab>>(() => new Map())
  const identity = JSON.stringify([props.sessionId, props.workingPath, props.requestUrl])
  const tabKey = JSON.stringify([props.sessionId, props.requestUrl])
  const titleFocus = usePendingTitleFocus()
  const pending = usePendingFocus(props.sessionId, props.requestUrl)
  const chooseTab = (tab: InspectorTab, spent: InspectorFocusRequest | null) => {
    setTabs(new Map([...tabs, [tabKey, tab]]))
    if (spent !== null) settleInspectorFocus(spent)
  }
  const focus =
    pending === null
      ? null
      : {
          request: pending,
          target: pending.target,
          settle: () => chooseTab(inspectorFocusTab(pending.target), pending),
        }
  return (
    <InspectorMarkdownContext value={props.markdown}>
      <InspectorFocusContext value={focus}>
        <BoundChangeRequestPanel
          key={identity}
          {...props}
          titleFocus={titleFocus}
          tab={
            pending === null ? (tabs.get(tabKey) ?? 'overview') : inspectorFocusTab(pending.target)
          }
          onTabChange={(tab) => chooseTab(tab, pending)}
        />
      </InspectorFocusContext>
    </InspectorMarkdownContext>
  )
}
