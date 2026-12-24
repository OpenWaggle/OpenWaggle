import type { SessionId } from '@shared/types/brand'
import {
  type ComponentProps,
  type ComponentType,
  lazy,
  type MouseEvent,
  type SyntheticEvent,
  Suspense,
  useEffect,
  useState,
} from 'react'
import { useMenuKeyboard } from '@/shared/hooks/useMenuKeyboard'
import { useTopLayerPopover } from '@/shared/hooks/useTopLayerPopover'
import { createRendererLogger } from '@/shared/lib/logger'
import { ContextMenu } from '@/shared/ui/ContextMenu'
import type { ArmedLink, LinkArming } from '../lib/link-arming'
import { loadSessionSummaryComponents } from '@/features/session-summary'
import type { TranscriptLinkPeers } from '../model/chunk-peers'
import type { ChangeRequestLinkPreview as LoadedPreview } from './ChangeRequestLinkPreview'

const logger = createRendererLogger('change-request-links')

/*
 * A request link is a plain link (`SafeMarkdownLink` marks it) until the person points at it,
 * focuses it or right-clicks it; only then do its preview, its click into the app and its menu
 * load, with the change request chunk. One set of listeners on the transcript serves every link.
 */
const ChangeRequestLinkPreview = lazy<ComponentType<ComponentProps<typeof LoadedPreview>>>(() =>
  loadSessionSummaryComponents().then(
    (chunk) => ({ default: chunk.ChangeRequestLinkPreview }),
    (error: unknown) => {
      logger.warn('Change request link previews did not load', { error: String(error) })
      return { default: PlainRequestLink }
    },
  ),
)

/**
 * A link whose preview did not load (an update swapped the hashed chunks) or threw: it stays a
 * plain link, and a press held for the preview goes through.
 */
function PlainRequestLink({ link }: { readonly link: ArmedLink }) {
  'use no memo'
  useEffect(() => {
    link.anchor.setAttribute('data-change-request-ready', '')
    if (link.clicked) link.anchor.click()
  }, [link])
  return null
}

const TRANSCRIPT_LINK_PEERS: TranscriptLinkPeers = {
  useTopLayerPopover,
  useMenuKeyboard,
  ContextMenu,
}

function requestLinkOf(event: SyntheticEvent) {
  const link = event.target instanceof Element ? event.target.closest('a') : null
  return link?.dataset.changeRequestLink === 'true' ? link : null
}

/** A click a link's loaded preview did not take: a plain press of the main button. */
function plainClick(event: MouseEvent) {
  return event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
}

/**
 * Markdown links to a pull or merge request preview on hover and focus, open in the app when the
 * Session links them, and offer link and unlink on right-click. The transcript area spreads
 * `listeners` on its own element and renders `preview` inside it; the preview draws in the top
 * layer, so the area's flex column gets no element of its own (the transcript keeps its
 * `min-h-18` place as the chat surface's direct child).
 */
export function useChangeRequestLinkScope({
  sessionId,
  projectPath,
  openInInspector,
}: {
  /** Null for a draft that is not a Session yet: its links preview but cannot be linked. */
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  /** Opens the Change request inspector beside the chat; null where the surface has none. */
  readonly openInInspector: ((url: string) => void) | null
}) {
  // It renders only when a link is reached or the Session changes, so the compiler's cache would
  // cost the chat surface more bytes than it saves renders.
  'use no memo'
  const [armed, setArmed] = useState<ArmedLink | null>(null)
  // A link already armed answers its own pointer, focus and right-click.
  const arm = (event: SyntheticEvent, arming: LinkArming) => {
    const anchor = requestLinkOf(event)
    if (anchor === null || anchor === armed?.anchor) return false
    // A press still held for the link armed keeps it armed, so its preview answers the press as
    // it asked instead of dropping it when the pointer crosses another link.
    if (armed?.clicked && armed.anchor.dataset.changeRequestReady === undefined) return false
    setArmed({ anchor, arming, id: (armed?.id ?? 0) + 1, clicked: false })
    return true
  }
  const listeners = {
    onPointerOver: (event: SyntheticEvent) => arm(event, { by: 'pointer' }),
    onFocus: (event: SyntheticEvent) => arm(event, { by: 'focus' }),
    onContextMenu: (event: MouseEvent) => {
      if (sessionId === null) return
      if (arm(event, { by: 'menu', x: event.clientX, y: event.clientY })) event.preventDefault()
    },
    // A press before the preview could take it (its code or the Session's links still loading)
    // waits for it, rather than leaving the app for the host's page.
    onClick: (event: MouseEvent) => {
      const anchor = requestLinkOf(event)
      if (anchor === null || anchor.dataset.changeRequestReady !== undefined) return
      if (!plainClick(event)) return
      event.preventDefault()
      const id = (armed?.id ?? 0) + (anchor === armed?.anchor ? 0 : 1)
      setArmed({ anchor, arming: armed?.arming ?? { by: 'pointer' }, id, clicked: true })
    },
  }
  const preview =
    armed === null ? null : (
      <Suspense fallback={null}>
        <ChangeRequestLinkPreview
          key={armed.id}
          link={armed}
          session={{ sessionId, projectPath, openInInspector }}
          peers={TRANSCRIPT_LINK_PEERS}
          broken={<PlainRequestLink link={armed} />}
          onDetached={() => setArmed((current) => (current === armed ? null : current))}
        />
      </Suspense>
    )
  return { listeners, preview }
}
