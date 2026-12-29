import type { LinkedIssue } from '@shared/types/linked-issue'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { isIssueUrl, linkedIssueIdentityFromUrl, linkedIssueKey } from '@shared/utils/issue-url'
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { LinkedChangeRequestView } from '@/queries/linked-change-request-view'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { useSessionLinkedIssues } from '@/queries/linked-issues'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import { useUIStore } from '@/shell/ui-store'
import type { ArmedLink } from '../lib/link-arming'
import type { ChangeRequestLinkSession, TranscriptLinkPeers } from '../model/chunk-peers'
import { ChangeRequestLinkMenu } from './ChangeRequestLinkMenu'
import { LinkedRequestPreview, UnlinkedRequestPreview } from './ChangeRequestPreviewCard'
import { IssuePreviewCard } from './IssuePreviewCard'
import { LinkHoverCard, useLinkHoverCard } from './LinkHoverCard'
import { QuietBoundary } from './QuietBoundary'

interface MenuPosition {
  readonly x: number
  readonly y: number
}

/** Where a context menu opens: the pointer, or under the link when a key asked for it. */
function menuPosition(event: MouseEvent, anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect()
  const keyboard = event.clientX === 0 && event.clientY === 0
  const position: MenuPosition = keyboard
    ? { x: rect.left, y: rect.bottom }
    : { x: event.clientX, y: event.clientY }
  return position
}

/**
 * Opens the request where the person's Change request open destination says, by the Session
 * Summary's own rule. This preview loads with the Summary's components, so they are already here.
 */
async function openLinkedChangeRequest(session: ChangeRequestLinkSession, url: string) {
  const summary = await loadSessionSummaryComponents()
  await summary.openChangeRequestAtDestination({
    url,
    projectPath: session.projectPath,
    ownerKey: session.sessionId ?? '',
    openInInspector: session.openInInspector,
  })
}

function openInApp(session: ChangeRequestLinkSession, url: string) {
  void openLinkedChangeRequest(session, url).catch((cause: unknown) => {
    useUIStore
      .getState()
      .showToast(ipcFailureMessage(cause, 'Could not open this request.'), 'error')
  })
}

/**
 * Takes the link's clicks and right-clicks. A plain click on a request the Session links opens it
 * where the person's Change request open destination says (the inspector by default); any other
 * click, and a modified one, opens where links open today. Until the Session's links are read
 * (`ready`), the transcript holds a plain click (`ArmedLink.clicked`) and this answers it once they
 * are; the anchor's `data-change-request-ready` tells the transcript this takes clicks now.
 */
function useLinkGestures(input: {
  readonly anchorRef: RefObject<HTMLAnchorElement | null>
  readonly ready: boolean
  readonly linkedUrl: string | null
  readonly session: ChangeRequestLinkSession
  readonly onMenu: (position: MenuPosition) => void
}) {
  const { anchorRef, ready, linkedUrl, session, onMenu } = input
  useEffect(() => {
    const anchor = anchorRef.current
    if (!anchor || !ready) return
    const click = (event: MouseEvent) => {
      if (linkedUrl === null || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      openInApp(session, linkedUrl)
    }
    anchor.addEventListener('click', click)
    anchor.dataset.changeRequestReady = ''
    return () => {
      delete anchor.dataset.changeRequestReady
      anchor.removeEventListener('click', click)
    }
  }, [anchorRef, ready, linkedUrl, session])
  useEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const contextMenu = (event: MouseEvent) => {
      if (session.sessionId === null) return
      event.preventDefault()
      onMenu(menuPosition(event, anchor))
    }
    anchor.addEventListener('contextmenu', contextMenu)
    return () => anchor.removeEventListener('contextmenu', contextMenu)
  }, [anchorRef, session, onMenu])
}

/** A press the transcript held while this loaded: in the app when linked, else as links open. */
function useHeldClick(
  link: ArmedLink,
  ready: boolean,
  linkedUrl: string | null,
  session: ChangeRequestLinkSession,
) {
  const answered = useRef(false)
  useEffect(() => {
    if (!link.clicked || !ready || answered.current) return
    answered.current = true
    if (linkedUrl !== null) openInApp(session, linkedUrl)
    // Ready now, so the transcript lets this press through to the browser.
    else link.anchor.click()
  }, [link, ready, linkedUrl, session])
}

/** A streamed reply that finishes replaces its DOM: a detached link's preview goes with it. */
function useDropWhenDetached(anchor: HTMLAnchorElement, onDetached: () => void) {
  const detached = useEffectEvent(onDetached)
  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (!anchor.isConnected) detached()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [anchor])
}

interface LinkPreviewProps {
  /** The link the person reached; a new one mounts a new preview (`key`). */
  readonly link: ArmedLink
  readonly session: ChangeRequestLinkSession
  /** The transcript's card placement and menu, lent with the link (`model/chunk-peers.ts`). */
  readonly peers: TranscriptLinkPeers
  /** The link left the document: the transcript drops this preview. */
  readonly onDetached: () => void
}

/**
 * The preview, the click into the app and the link menu of one request link in the transcript.
 * One that throws leaves the chat standing: the transcript's `broken` keeps the link a plain one.
 */
export function ChangeRequestLinkPreview({
  broken,
  ...props
}: LinkPreviewProps & { readonly broken: ReactNode }) {
  return (
    <QuietBoundary what="A change request link preview" fallback={broken}>
      <LinkPreview {...props} />
    </QuietBoundary>
  )
}

function resolvePreviewTarget(
  url: string,
  requests: readonly LinkedChangeRequestView[],
  issues: readonly LinkedIssue[],
) {
  if (isIssueUrl(url)) {
    const issueIdentity = linkedIssueIdentityFromUrl(url)
    const issueKey = issueIdentity === null ? null : linkedIssueKey(issueIdentity)
    const linkedIssue = issues.find((item) => item.key === issueKey) ?? null
    return { kind: 'issue' as const, issueIdentity, linkedIssue }
  }
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const key = identity === null ? null : linkedChangeRequestKey(identity)
  const view = requests.find((request) => request.key === key) ?? null
  return { kind: 'change-request' as const, identity, view }
}

function PreviewOverlay({
  target,
  sessionId,
  anchorRef,
  card,
  peers,
  menuAt,
  onCloseMenu,
}: {
  readonly target: ReturnType<typeof resolvePreviewTarget>
  readonly sessionId: ChangeRequestLinkSession['sessionId']
  readonly anchorRef: RefObject<HTMLAnchorElement>
  readonly card: ReturnType<typeof useLinkHoverCard>
  readonly peers: TranscriptLinkPeers
  readonly menuAt: MenuPosition | null
  readonly onCloseMenu: () => void
}) {
  if (target.kind === 'issue') {
    if (target.issueIdentity === null) return null
    return (
      <>
        <LinkHoverCard anchorRef={anchorRef} card={card} peers={peers}>
          <IssuePreviewCard
            identity={target.issueIdentity}
            linkedIssue={target.linkedIssue}
            canLink={sessionId !== null}
          />
        </LinkHoverCard>
        {sessionId === null ? null : (
          <ChangeRequestLinkMenu
            sessionId={sessionId}
            url={target.linkedIssue?.identity.url ?? target.issueIdentity.url}
            linked={target.linkedIssue !== null}
            kind="issue"
            position={menuAt}
            peers={peers}
            onClose={onCloseMenu}
          />
        )}
      </>
    )
  }
  if (target.identity === null) return null
  return (
    <>
      <LinkHoverCard anchorRef={anchorRef} card={card} peers={peers}>
        {target.view === null ? (
          <UnlinkedRequestPreview identity={target.identity} canLink={sessionId !== null} />
        ) : (
          <LinkedRequestPreview view={target.view} />
        )}
      </LinkHoverCard>
      {sessionId === null ? null : (
        <ChangeRequestLinkMenu
          sessionId={sessionId}
          url={target.view?.url ?? target.identity.url}
          linked={target.view !== null}
          position={menuAt}
          peers={peers}
          onClose={onCloseMenu}
        />
      )}
    </>
  )
}

function LinkPreview({ link, session, peers, onDetached }: LinkPreviewProps) {
  const { arming } = link
  const anchorRef = useRef(link.anchor)
  const url = link.anchor.getAttribute('href') ?? ''
  const { sessionId } = session
  const { requests, loaded, error } = useSessionLinkedChangeRequests(sessionId)
  const { issues } = useSessionLinkedIssues(sessionId)
  // A draft links nothing; a Session's links are known once read, or once the read failed.
  const ready = sessionId === null || loaded || error !== null
  const target = resolvePreviewTarget(url, requests, issues)
  const [menuAt, setMenuAt] = useState<MenuPosition | null>(
    arming.by === 'menu' && sessionId !== null ? { x: arming.x, y: arming.y } : null,
  )
  const card = useLinkHoverCard({
    anchorRef,
    openOnMount: arming.by !== 'menu',
    suppressed: menuAt !== null,
  })
  const linkedUrl = target.kind === 'change-request' ? (target.view?.url ?? null) : null
  useLinkGestures({ anchorRef, ready, linkedUrl, session, onMenu: setMenuAt })
  useHeldClick(link, ready, linkedUrl, session)
  useDropWhenDetached(link.anchor, onDetached)

  return (
    <PreviewOverlay
      target={target}
      sessionId={sessionId}
      anchorRef={anchorRef}
      card={card}
      peers={peers}
      menuAt={menuAt}
      onCloseMenu={() => setMenuAt(null)}
    />
  )
}
