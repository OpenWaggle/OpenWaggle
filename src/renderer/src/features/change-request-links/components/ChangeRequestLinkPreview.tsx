import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { useSessionLinkedChangeRequests } from '@/queries/linked-change-requests'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import { useUIStore } from '@/shell/ui-store'
import type { ArmedLink } from '../lib/link-arming'
import type { ChangeRequestLinkSession, TranscriptLinkPeers } from '../model/chunk-peers'
import { ChangeRequestLinkMenu } from './ChangeRequestLinkMenu'
import { LinkedRequestPreview, UnlinkedRequestPreview } from './ChangeRequestPreviewCard'
import { LinkHoverCard, useLinkHoverCard } from './LinkHoverCard'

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
 * click, and a modified one, opens where links open today.
 */
function useLinkGestures(input: {
  readonly anchorRef: RefObject<HTMLAnchorElement | null>
  readonly linkedUrl: string | null
  readonly session: ChangeRequestLinkSession
  readonly onMenu: (position: MenuPosition) => void
}) {
  const { anchorRef, linkedUrl, session, onMenu } = input
  useEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    const click = (event: MouseEvent) => {
      if (linkedUrl === null || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      openInApp(session, linkedUrl)
    }
    const contextMenu = (event: MouseEvent) => {
      if (session.sessionId === null) return
      event.preventDefault()
      onMenu(menuPosition(event, anchor))
    }
    anchor.addEventListener('click', click)
    anchor.addEventListener('contextmenu', contextMenu)
    return () => {
      anchor.removeEventListener('click', click)
      anchor.removeEventListener('contextmenu', contextMenu)
    }
  }, [anchorRef, linkedUrl, session, onMenu])
}

/** The preview, the click into the app and the link menu of one request link in the transcript. */
export function ChangeRequestLinkPreview({
  link,
  session,
  peers,
}: {
  /** The link the person reached; a new one mounts a new preview (`key`). */
  readonly link: ArmedLink
  readonly session: ChangeRequestLinkSession
  /** The transcript's card placement and menu, lent with the link (`model/chunk-peers.ts`). */
  readonly peers: TranscriptLinkPeers
}) {
  const { arming } = link
  const anchorRef = useRef(link.anchor)
  const url = link.anchor.getAttribute('href') ?? ''
  const { sessionId } = session
  const { requests } = useSessionLinkedChangeRequests(sessionId)
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const key = identity === null ? null : linkedChangeRequestKey(identity)
  const view = requests.find((request) => request.key === key) ?? null
  const [menuAt, setMenuAt] = useState<MenuPosition | null>(
    arming.by === 'menu' && sessionId !== null ? { x: arming.x, y: arming.y } : null,
  )
  const card = useLinkHoverCard({
    anchorRef,
    openOnMount: arming.by !== 'menu',
    suppressed: menuAt !== null,
  })
  useLinkGestures({ anchorRef, linkedUrl: view?.url ?? null, session, onMenu: setMenuAt })

  if (identity === null) return null
  return (
    <>
      <LinkHoverCard anchorRef={anchorRef} card={card} peers={peers}>
        {view === null ? (
          <UnlinkedRequestPreview identity={identity} canLink={sessionId !== null} />
        ) : (
          <LinkedRequestPreview view={view} />
        )}
      </LinkHoverCard>
      {sessionId === null ? null : (
        <ChangeRequestLinkMenu
          sessionId={sessionId}
          url={view?.url ?? identity.url}
          linked={view !== null}
          position={menuAt}
          peers={peers}
          onClose={() => setMenuAt(null)}
        />
      )}
    </>
  )
}
