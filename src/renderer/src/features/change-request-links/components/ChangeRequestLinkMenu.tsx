import type { SessionId } from '@shared/types/brand'
import { Link2, Link2Off } from 'lucide-react'
import { useRef } from 'react'
import { useLinkedChangeRequestActions } from '@/queries/linked-change-requests'
import { useLinkedIssueActions } from '@/queries/linked-issues'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import type { TranscriptLinkPeers } from '../model/chunk-peers'

interface LinkMenuResult {
  readonly status: string
  readonly message?: string
}

/** What the person is told when the Host did not do what the menu asked; null when it did. */
function refusalOf(result: LinkMenuResult, kind: 'change-request' | 'issue') {
  if (result.status === 'refused' || result.status === 'failed') {
    return result.message ?? "Could not change the session's links."
  }
  if (result.status === 'dismissed') {
    return kind === 'issue'
      ? 'This issue was unlinked from the session earlier.'
      : 'This request was unlinked from the session earlier.'
  }
  return null
}

/** Right-click on a request link in the transcript: link it to the Session, or unlink it. */
export function ChangeRequestLinkMenu({
  sessionId,
  url,
  linked,
  kind = 'change-request',
  position,
  peers,
  onClose,
}: {
  readonly sessionId: SessionId
  readonly url: string
  readonly linked: boolean
  readonly kind?: 'change-request' | 'issue'
  /** Null while the menu is shut; it stays mounted so focus returns to the link on close. */
  readonly position: { readonly x: number; readonly y: number } | null
  /** The app's context menu and its keys, lent by the transcript. */
  readonly peers: TranscriptLinkPeers
  readonly onClose: () => void
}) {
  const prActions = useLinkedChangeRequestActions(sessionId)
  const issueActions = useLinkedIssueActions(sessionId)
  const actions = kind === 'issue' ? issueActions : prActions
  const menuRef = useRef<HTMLDivElement>(null)
  const open = position !== null
  const { ContextMenu } = peers
  const handleKeyDown = peers.useMenuKeyboard({
    enabled: true,
    isOpen: open,
    panelRef: menuRef,
    onClose,
  })
  const Icon = linked ? Link2Off : Link2

  function choose() {
    onClose()
    const change = linked ? actions.unlink({ url }) : actions.link({ url })
    void change.then((result: LinkMenuResult) => {
      const refusal = refusalOf(result, kind)
      if (refusal !== null) useUIStore.getState().showToast(refusal, 'error')
    })
  }

  return (
    <ContextMenu open={open} onClose={onClose} position={position ?? { x: 0, y: 0 }}>
      <div
        ref={menuRef}
        role="menu"
        aria-label={kind === 'issue' ? 'Issue link' : 'Change request link'}
        onKeyDown={handleKeyDown}
      >
        <Button
          type="button"
          role="menuitem"
          tabIndex={-1}
          variant="unstyled"
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
          onClick={choose}
        >
          <Icon aria-hidden="true" className="size-3 shrink-0" />
          {linked ? 'Unlink from session' : 'Link to session'}
        </Button>
      </div>
    </ContextMenu>
  )
}
