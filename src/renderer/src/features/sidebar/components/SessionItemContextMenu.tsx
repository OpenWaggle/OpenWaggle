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
  FolderInput,
  Link,
  Pin,
  PinOff,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { SessionStatus } from '@shared/types/session-status'
import { useId, useState } from 'react'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { useSessionTitleRegeneration } from '@/features/session-title'
import { copySessionLink } from '@/features/sessions/commands'
import { useSessionStatusStore } from '@/features/sessions/state'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { ContextMenu } from '@/shared/ui/ContextMenu'
import { useUIStore } from '@/shell/ui-store'
import type { SidebarSessionActions } from '../model'
import { ChatDeleteDialog } from './ChatDeleteDialog'
import { MoveChatToProjectDialog } from './MoveChatToProjectDialog'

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
   * A Chat belongs to no project (ADR 0075), so it has nothing to clone into yet, and deleting it
   * moves its folder to the Trash, which its own delete dialog says.
   */
  readonly chat?: boolean
  /** The Session's title, which the Chat delete dialog names. */
  readonly title?: string
  /**
   * A Chat the person started, not a Worker of one: it can move to a project, once (ADR 0075).
   * Absent for every other Session, so their menus never offer the move.
   */
  readonly movableChat?: { readonly title: string }
}

/** The statuses of a Session with a Run the Host still holds: the move waits for it to end. */
const RUN_ACTIVE_STATUSES: ReadonlySet<SessionStatus> = new Set([
  'connecting',
  'working',
  'awaiting-input',
  'waggle-running',
])

const MOVE_WHILE_RUNNING_REASON = 'Available once this chat finishes its run.'

/** The confirmation Delete asks for: a Queen's or parent's names the Workers it takes along. */
function sessionDeleteConfirmation(directWorkerCount: number) {
  return directWorkerCount > 0
    ? {
        title: 'Delete this session and its Workers?',
        detail: 'Every Worker under this session is deleted with it. This cannot be undone.',
      }
    : { title: 'Delete this session?', detail: 'This cannot be undone.' }
}

/**
 * Delete asks first. A Chat's dialog says its folder moves to the Trash (ADR 0075); it is the app's
 * own, outside the menu, so it stays open after the menu closes. Any other Session asks natively.
 */
function useSessionDeleteConfirmation(input: {
  readonly sessionId: SessionId
  readonly state: SessionRowMenuState
  readonly actions: SidebarSessionActions
  readonly onClose: () => void
}) {
  const { sessionId, state, actions, onClose } = input
  const showToast = useUIStore((store) => store.showToast)
  const [chatDeleteOpen, setChatDeleteOpen] = useState(false)

  function confirm() {
    onClose()
    if (state.chat === true) {
      setChatDeleteOpen(true)
      return
    }
    const confirmation = sessionDeleteConfirmation(state.directWorkerCount ?? 0)
    void api
      .showConfirm(confirmation.title, confirmation.detail)
      .then((confirmed) => {
        if (confirmed) actions.delete(sessionId)
      })
      .catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : String(error), 'error')
      })
  }

  const dialog = chatDeleteOpen ? (
    <ChatDeleteDialog
      sessionId={sessionId}
      title={state.title ?? ''}
      directWorkerCount={state.directWorkerCount ?? 0}
      onCancel={() => setChatDeleteOpen(false)}
      onDelete={() => {
        setChatDeleteOpen(false)
        actions.delete(sessionId)
      }}
    />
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

function SessionMenuButton({
  icon: Icon,
  label,
  danger = false,
  disabled = false,
  description,
  onClick,
}: {
  readonly icon: typeof Eye
  readonly label: string
  readonly danger?: boolean
  readonly disabled?: boolean
  /** Why the item is disabled, shown under its label and read as its description. */
  readonly description?: string
  readonly onClick: () => void
}) {
  const descriptionId = useId()
  return (
    <Button
      variant="unstyled"
      type="button"
      disabled={disabled}
      onClick={onClick}
      {...(description ? { 'aria-label': label, 'aria-describedby': descriptionId } : {})}
      className={`flex w-full items-start gap-2 px-3 py-1.5 text-left text-xs text-text-secondary transition-colors enabled:hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-50${danger ? ' hover:text-error' : ''}`}
    >
      <Icon className="mt-0.5 size-3 shrink-0" />
      <span className="flex flex-col gap-0.5">
        <span>{label}</span>
        {description ? (
          <span id={descriptionId} className="text-text-tertiary">
            {description}
          </span>
        ) : null}
      </span>
    </Button>
  )
}

/** The row's Move to project… item, and the dialog it opens (ADR 0075). */
function useChatMove(sessionId: SessionId, onClose: () => void) {
  const [moving, setMoving] = useState(false)
  const status = useSessionStatusStore((store) => store.statuses.get(sessionId) ?? 'idle')
  return {
    running: RUN_ACTIVE_STATUSES.has(status),
    open: moving,
    start: () => {
      onClose()
      setMoving(true)
    },
    close: () => setMoving(false),
  }
}

type ChatMove = ReturnType<typeof useChatMove>

function MoveToProjectItem({ chatMove }: { readonly chatMove: ChatMove }) {
  return (
    <SessionMenuButton
      icon={FolderInput}
      label="Move to project…"
      disabled={chatMove.running}
      {...(chatMove.running ? { description: MOVE_WHILE_RUNNING_REASON } : {})}
      onClick={chatMove.start}
    />
  )
}

/** Rendered beside the menu, not in it: the menu closes as the dialog opens. */
function ChatMoveDialog(props: {
  readonly sessionId: SessionId
  readonly chat: SessionRowMenuState['movableChat']
  readonly chatMove: ChatMove
}) {
  if (!props.chatMove.open || !props.chat) return null
  return (
    <MoveChatToProjectDialog
      sessionId={props.sessionId}
      title={props.chat.title}
      onClose={props.chatMove.close}
    />
  )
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
