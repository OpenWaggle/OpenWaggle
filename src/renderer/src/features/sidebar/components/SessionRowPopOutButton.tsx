import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { ArrowLeftToLine, PictureInPicture2 } from 'lucide-react'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { Button } from '@/shared/ui/Button'
import type { SidebarSessionActions } from '../model'
import { SessionMenuButton } from './SessionMenuButton'

/**
 * Pop out, or Return to app on the popped-out Session's row (`docs/specs/session-pop-out.md`,
 * decision 3). Returning opens the Session in this window, as a click on its row does, which takes
 * it back from its pop-out.
 */
function usePopOutRowCommand(sessionId: SessionId, actions: SidebarSessionActions) {
  const poppedOut = useIsSessionPoppedOut(sessionId)
  return {
    poppedOut,
    Icon: poppedOut ? ArrowLeftToLine : PictureInPicture2,
    label: poppedOut ? 'Return to app' : 'Pop out',
    run: () => (poppedOut ? actions.select(sessionId) : actions.popOut(sessionId)),
  }
}

/** The row's hover icon, beside Pin and the menu trigger. */
export function SessionRowPopOutButton({
  session,
  actions,
}: {
  readonly session: SessionSummary
  readonly actions: SidebarSessionActions
}) {
  const command = usePopOutRowCommand(SessionId(String(session.id)), actions)
  return (
    <Button
      variant="unstyled"
      type="button"
      data-qa="sidebar-row-pop-out"
      aria-label={`${command.label}: ${session.title}`}
      title={command.poppedOut ? 'Return to app' : 'Pop out'}
      {...(command.poppedOut
        ? {}
        : { 'aria-description': 'Moves this session into a small window above other apps.' })}
      onClick={(event) => {
        event.stopPropagation()
        command.run()
      }}
      className="flex size-5 shrink-0 items-center justify-center rounded text-text-tertiary opacity-0 transition-[background-color,color,opacity] hover:bg-bg-hover hover:text-text-secondary group-hover:opacity-100 focus:opacity-100"
    >
      <command.Icon aria-hidden="true" className="size-3" />
    </Button>
  )
}

/**
 * The row menu's item, in the sidebar and the Hive panel, which share the menu. An archived
 * Session has none.
 */
export function SessionPopOutMenuItem({
  sessionId,
  archived,
  actions,
  closeAfter,
}: {
  readonly sessionId: SessionId
  readonly archived: boolean
  readonly actions: SidebarSessionActions
  readonly closeAfter: (action: () => void) => void
}) {
  const command = usePopOutRowCommand(sessionId, actions)
  if (archived) return null
  return (
    <SessionMenuButton
      icon={command.Icon}
      label={command.label}
      onClick={() => closeAfter(command.run)}
    />
  )
}
