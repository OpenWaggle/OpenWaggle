import type { SessionId } from '@shared/types/brand'
import type { SessionStatus } from '@shared/types/session-status'
import { type RegisteredRouter, useRouter } from '@tanstack/react-router'
import { FolderInput } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import { SessionMenuButton } from './SessionMenuButton'

/** The dialog loads on first use; opening the row's menu starts the load, so it is there in time. */
const loadMoveDialog = () => import('./MoveChatToProjectDialog')
const LazyMoveChatToProjectDialog = lazy(() =>
  loadMoveDialog().then((module) => ({ default: module.MoveChatToProjectDialog })),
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
  // Only a head start: the dialog loads again, or reports the failure, when it opens.
  useEffect(() => void loadMoveDialog().catch(() => undefined), [])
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

/**
 * A file open in the Files panel without a root is read from the Session's folder, which the move
 * makes the project's. Naming the Chat folder keeps a Chat file open across the move (ADR 0076).
 */
function keepChatFileOpen(router: RegisteredRouter, sessionId: SessionId, chatFolderPath: string) {
  const { pathname, search } = router.state.location
  if (pathname !== `/sessions/${String(sessionId)}`) return
  if (search.panel !== 'file' || !search.filePath || search.fileRoot) return
  void router.navigate({
    to: '/sessions/$sessionId',
    params: { sessionId: String(sessionId) },
    search: (previous) => ({ ...previous, fileRoot: chatFolderPath }),
    replace: true,
  })
}

function OpenChatMoveDialog(props: {
  readonly sessionId: SessionId
  readonly title: string
  readonly onClose: () => void
}) {
  const router = useRouter()
  const sessions = useSessionStore((state) => state.sessions)
  const showMoved = (projectPath: string, chatFolderPath: string | undefined) => {
    if (chatFolderPath) keepChatFileOpen(router, props.sessionId, chatFolderPath)
    // The Chat leaves Chats: show it where it went, Projects unfolded if the person folded it.
    useSidebarViewStore.getState().revealProject(projectPath)
    void useSessionStore.getState().loadSessions()
  }
  return (
    <Suspense fallback={null}>
      <LazyMoveChatToProjectDialog {...props} sessions={sessions} onMoved={showMoved} />
    </Suspense>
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
    <OpenChatMoveDialog
      sessionId={props.sessionId}
      title={props.chat.title}
      onClose={props.chatMove.close}
    />
  )
}
