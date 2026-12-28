import type { SessionId } from '@shared/types/brand'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  Copy,
  Edit3,
  Eye,
  Link,
  Pin,
  PinOff,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { useSessionTitleRegeneration } from '@/features/session-title'
import { copySessionLink } from '@/features/sessions/commands'
import { searchForgetsSentence } from '@/features/sessions/lib'
import { readSessionSavedNotes } from '@/queries/session-saved-notes'
import { api } from '@/shared/lib/ipc'
import { ContextMenu } from '@/shared/ui/ContextMenu'
import { useUIStore } from '@/shell/ui-store'
import type { SidebarSessionActions } from '../model'
import { ChatMoveDialog, MoveToProjectItem, useChatMove } from './SessionChatMoveMenu'
import { SessionMenuButton } from './SessionMenuButton'
import { SessionPopOutMenuItem } from './SessionRowPopOutButton'
import type { SessionDeleteDialogKind } from './SessionDeleteDialog'

const LazySessionDeleteDialog = lazy(() =>
  import('./SidebarDeferredSurfaces').then((module) => ({
    default: module.SessionDeleteDialog,
  })),
)

interface SessionItemContextMenuProps {
  readonly open: boolean
  readonly position: { readonly x: number; readonly y: number }
  readonly sessionId: SessionId
  readonly state: SessionRowMenuState
  readonly actions: SidebarSessionActions
  readonly commands: SessionRowMenuCommands
  readonly onClose: () => void
}

/** What the row knows about its Session that changes the menu. */
interface SessionRowMenuState {
  readonly isPinned: boolean
  /**
   * An archived row cannot be archived again; the item becomes Unarchive (ADR 0051). Unarchive
   * brings the Session back to the sidebar, the same action the Session Hub's restore uses.
   * "Unarchive" rather than "Restore": Restore reads as restoring a conversation or checkpoint.
   */
  readonly archived?: boolean
  /**
   * The Session's direct Workers, archived ones included. Deleting the Session deletes every
   * Worker under it, so the confirmation says so.
   */
  readonly directWorkerCount?: number
  /**
   * A Chat belongs to no project (ADR 0076), so it has nothing to clone into yet, and deleting it
   * moves its folder to the Trash, which its own delete dialog says.
   */
  readonly chat?: boolean
  /** The Session's title, which the Chat delete dialog names. */
  readonly title?: string
  /**
   * A Chat the person started, not a Worker of one: it can move to a project, once (ADR 0076).
   * Absent for every other Session, so their menus never offer the move.
   */
  readonly movableChat?: { readonly title: string }
}

/**
 * The native confirmation Delete asks for: a Queen's or parent's names the Workers it takes along,
 * and every one says the agent no longer finds the Session in searches (#622 decision 20).
 */
function sessionDeleteConfirmation(directWorkerCount: number) {
  const searches = searchForgetsSentence('session')
  return directWorkerCount > 0
    ? {
        title: 'Delete this session and its Workers?',
        detail: `Every Worker under this session is deleted with it. This cannot be undone. ${searches}`,
      }
    : { title: 'Delete this session?', detail: `This cannot be undone. ${searches}` }
}

/**
 * Which dialog a Session that is not a Chat gets: the app's own when it owns a Chat folder (ADR
 * 0076), which the Host answers by ownership, or saved notes the person may delete with it (#622),
 * else the native confirmation. A failed folder read counts as none; the notes read never fails.
 */
async function sessionDeleteDialogKind(sessionId: SessionId) {
  const [folder, notes] = await Promise.all([
    api.getChatFolderContents(sessionId).catch(() => null),
    readSessionSavedNotes([sessionId]),
  ])
  if (folder !== null) return 'moved-to-project'
  return notes.length > 0 ? 'session' : null
}

/**
 * Delete asks first. A Chat's dialog says its folder moves to the Trash (ADR 0076), as does a
 * moved Session's, which names the folder; a Session that saved notes offers to delete them too
 * (#622). The dialog is the app's own, outside the menu, so it stays open after the menu closes.
 * Any other Session asks natively.
 */
function useSessionDeleteConfirmation(input: {
  readonly sessionId: SessionId
  readonly state: SessionRowMenuState
  readonly actions: SidebarSessionActions
  readonly onClose: () => void
}) {
  const { sessionId, state, actions, onClose } = input
  const showToast = useUIStore((store) => store.showToast)
  const [dialogKind, setDialogKind] = useState<SessionDeleteDialogKind | null>(null)

  async function confirmNatively() {
    const confirmation = sessionDeleteConfirmation(state.directWorkerCount ?? 0)
    if (await api.showConfirm(confirmation.title, confirmation.detail)) actions.delete(sessionId)
  }

  function confirm() {
    onClose()
    if (state.chat === true) {
      setDialogKind('chat')
      return
    }
    void sessionDeleteDialogKind(sessionId)
      .then((kind) => (kind ? setDialogKind(kind) : confirmNatively()))
      .catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : String(error), 'error')
      })
  }

  const dialog = dialogKind ? (
    <Suspense fallback={null}>
      <LazySessionDeleteDialog
        sessionId={sessionId}
        title={state.title ?? ''}
        kind={dialogKind}
        directWorkerCount={state.directWorkerCount ?? 0}
        onCancel={() => setDialogKind(null)}
        onDelete={(choice) => {
          setDialogKind(null)
          actions.delete(sessionId, choice)
        }}
      />
    </Suspense>
  ) : null
  return { confirm, dialog }
}

/** Commands that act on this row rather than on the Session alone. */
export interface SessionRowMenuCommands {
  /** Put the row's title into its inline rename field. */
  readonly rename: () => void
  /**
   * Keyboard route for reordering a pinned row, null when the move does not apply.
   *
   * Dragging is the only pointer route for Manual order, and dragging alone fails WCAG 2.2
   * SC 2.1.1 Keyboard and SC 2.5.7 Dragging Movements. This menu opens from the keyboard, so these
   * give reordering a route that needs no sustained gesture.
   */
  readonly moveUp?: (() => void) | null
  readonly moveDown?: (() => void) | null
  /**
   * Restore an archived Session, for rows whose menu shows Unarchive in place of Archive (ADR
   * 0051). The caller owns the mutation, so a menu without one simply has no Unarchive item.
   */
  readonly restore?: (() => void) | null
}

export function SessionItemContextMenu({
  open,
  position,
  sessionId,
  state,
  actions,
  commands,
  onClose,
}: SessionItemContextMenuProps) {
  const { isPinned, archived = false } = state
  const { moveUp, moveDown, restore } = commands
  const titleRegeneration = useSessionTitleRegeneration(sessionId)
  const notificationMute = useSessionNotificationMute(String(sessionId))
  const deletion = useSessionDeleteConfirmation({ sessionId, state, actions, onClose })
  const chatMove = useChatMove(sessionId, onClose)

  function closeAfter(action: () => void) {
    action()
    onClose()
  }

  return (
    <>
      {deletion.dialog}
      <ContextMenu open={open} onClose={onClose} position={position}>
        <SessionMenuButton
          icon={isPinned ? PinOff : Pin}
          label={isPinned ? 'Unpin session' : 'Pin session'}
          onClick={() => closeAfter(() => actions.togglePin(sessionId))}
        />
        {moveUp ? (
          <SessionMenuButton icon={ArrowUp} label="Move up" onClick={() => closeAfter(moveUp)} />
        ) : null}
        {moveDown ? (
          <SessionMenuButton
            icon={ArrowDown}
            label="Move down"
            onClick={() => closeAfter(moveDown)}
          />
        ) : null}
        <SessionMenuButton
          icon={Edit3}
          label="Rename session"
          onClick={() => closeAfter(commands.rename)}
        />
        {titleRegeneration.available ? (
          <SessionMenuButton
            icon={Sparkles}
            label={titleRegeneration.isRegenerating ? 'Regenerating title…' : 'Regenerate title'}
            disabled={titleRegeneration.isRegenerating}
            onClick={() => closeAfter(titleRegeneration.regenerate)}
          />
        ) : null}
        <SessionMenuButton
          icon={Eye}
          label="Mark as unread"
          onClick={() => closeAfter(() => actions.markUnread(sessionId))}
        />
        <SessionMenuButton
          icon={notificationMute.muted ? Bell : BellOff}
          label={notificationMute.muted ? 'Unmute notifications' : 'Mute notifications'}
          onClick={() => closeAfter(notificationMute.toggle)}
        />
        {state.chat === true ? null : (
          <SessionMenuButton
            icon={Copy}
            label="Clone to new session"
            onClick={() => closeAfter(() => actions.clone(sessionId))}
          />
        )}
        {state.movableChat ? <MoveToProjectItem chatMove={chatMove} /> : null}
        <SessionMenuButton
          icon={Link}
          label="Copy session link"
          onClick={() => closeAfter(() => copySessionLink(String(sessionId)))}
        />
        <SessionPopOutMenuItem
          sessionId={sessionId}
          archived={archived}
          actions={actions}
          closeAfter={closeAfter}
        />
        {archived && restore ? (
          <SessionMenuButton icon={RotateCcw} label="Unarchive session" onClick={restore} />
        ) : archived ? null : (
          <SessionMenuButton
            icon={Archive}
            label="Archive session"
            onClick={() => closeAfter(() => actions.archive(sessionId))}
          />
        )}
        <SessionMenuButton icon={Trash2} label="Delete session" danger onClick={deletion.confirm} />
      </ContextMenu>
      <ChatMoveDialog sessionId={sessionId} chat={state.movableChat} chatMove={chatMove} />
    </>
  )
}
