import type { SessionId } from '@shared/types/brand'
import { lazy, type ReactNode, type SyntheticEvent, Suspense, useState } from 'react'
import { useMenuKeyboard } from '@/shared/hooks/useMenuKeyboard'
import { useTopLayerPopover } from '@/shared/hooks/useTopLayerPopover'
import { ContextMenu } from '@/shared/ui/ContextMenu'
import type { ArmedLink, LinkArming } from '../lib/link-arming'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type { TranscriptLinkPeers } from '../model/chunk-peers'

/*
 * A request link is a plain link (`SafeMarkdownLink` marks it) until the person points at it,
 * focuses it or right-clicks it; only then do its preview, its click into the app and its menu
 * load, with the change request chunk. One listener here serves every link in the transcript.
 */
const ChangeRequestLinkPreview = lazy(() =>
  loadSessionSummaryComponents().then((chunk) => ({ default: chunk.ChangeRequestLinkPreview })),
)

const TRANSCRIPT_LINK_PEERS: TranscriptLinkPeers = {
  useTopLayerPopover,
  useMenuKeyboard,
  ContextMenu,
}

function requestLinkOf(event: SyntheticEvent) {
  const link = event.target instanceof Element ? event.target.closest('a') : null
  return link?.dataset.changeRequestLink === 'true' ? link : null
}

/**
 * Inside it, Markdown links to a pull or merge request preview on hover and focus, open in the app
 * when the Session links them, and offer link and unlink on right-click.
 */
export function ChangeRequestLinkScope({
  sessionId,
  projectPath,
  openInInspector,
  children,
}: {
  /** Null for a draft that is not a Session yet: its links preview but cannot be linked. */
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  /** Opens the Change request inspector beside the chat; null where the surface has none. */
  readonly openInInspector: ((url: string) => void) | null
  readonly children: ReactNode
}) {
  // It renders only when a link is reached or the Session changes, so the compiler's cache would
  // cost the chat surface more bytes than it saves renders.
  'use no memo'
  const [armed, setArmed] = useState<ArmedLink | null>(null)
  // A link already armed answers its own pointer, focus and right-click.
  const arm = (event: SyntheticEvent, arming: LinkArming) => {
    const anchor = requestLinkOf(event)
    if (anchor === null || anchor === armed?.anchor) return false
    setArmed({ anchor, arming, id: (armed?.id ?? 0) + 1 })
    return true
  }
  return (
    <div
      className="contents"
      onPointerOver={(event) => arm(event, { by: 'pointer' })}
      onFocus={(event) => arm(event, { by: 'focus' })}
      onContextMenu={(event) => {
        if (sessionId === null) return
        if (arm(event, { by: 'menu', x: event.clientX, y: event.clientY })) event.preventDefault()
      }}
    >
      {children}
      {armed === null ? null : (
        <Suspense fallback={null}>
          <ChangeRequestLinkPreview
            key={armed.id}
            link={armed}
            session={{ sessionId, projectPath, openInInspector }}
            peers={TRANSCRIPT_LINK_PEERS}
          />
        </Suspense>
      )}
    </div>
  )
}
