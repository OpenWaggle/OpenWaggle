import type { SessionId } from '@shared/types/brand'
import type { SessionStatus } from '@shared/types/session-status'
import { FolderInput } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useSessionStatusStore } from '@/features/sessions/state'
import { SessionMenuButton } from './SessionMenuButton'

const LazyMoveChatToProjectDialog = lazy(() =>
  import('./SidebarDeferredSurfaces').then((module) => ({
    default: module.MoveChatToProjectDialog,
  })),
)

/** The statuses of a Session with a Run the Host still holds: the move waits for it to end. */
const RUN_ACTIVE_STATUSES: ReadonlySet<SessionStatus> = new Set([
  'connecting',
  'working',
  'awaiting-input',
  'waggle-running',
])

const MOVE_WHILE_RUNNING_REASON = 'Available once this chat finishes its run.'

/** The row's Move to project… item, and the dialog it opens (ADR 0076). */
export function useChatMove(sessionId: SessionId, onClose: () => void) {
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

export function MoveToProjectItem({ chatMove }: { readonly chatMove: ChatMove }) {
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
export function ChatMoveDialog(props: {
  readonly sessionId: SessionId
  readonly chat: { readonly title: string } | undefined
  readonly chatMove: ChatMove
}) {
  if (!props.chatMove.open || !props.chat) return null
  return (
    <Suspense fallback={null}>
      <LazyMoveChatToProjectDialog
        sessionId={props.sessionId}
        title={props.chat.title}
        onClose={props.chatMove.close}
      />
    </Suspense>
  )
}
