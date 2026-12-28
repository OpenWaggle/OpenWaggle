import type { SessionId } from '@shared/types/brand'
import type { ReactNode } from 'react'
import { useParallelWaggleGroupSync } from '@/features/parallel-waggle'
import { FloatingNotices } from '../FloatingNotices'
import { ToastOverlay } from '../ToastOverlay'
import { PopOutHeader } from './PopOutHeader'
import { usePopOutLifecycle } from './usePopOutLifecycle'

/**
 * A Session pop-out's shell (`docs/specs/session-pop-out.md`): one Session's chat in a small window
 * above other apps, with no sidebar, terminal, right panel or Browser preview. It shows the Session
 * its window role names, whatever the route says.
 */
function PopOutShell({
  sessionId,
  children,
}: {
  readonly sessionId: SessionId
  readonly children: ReactNode
}) {
  usePopOutLifecycle(sessionId)
  // Ask other models reads the group list and the held Sessions, which a group's event keeps current.
  useParallelWaggleGroupSync()
  return (
    <div data-qa="pop-out-shell" className="flex size-full flex-col overflow-hidden bg-bg">
      <PopOutHeader sessionId={sessionId} />
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
      <FloatingNotices>
        <ToastOverlay />
      </FloatingNotices>
    </div>
  )
}

/** The pop-out's page around `children`, its chat; loaded with `loadPopOutShell`. */
export function popOutShellElement(sessionId: SessionId, children: ReactNode) {
  return <PopOutShell sessionId={sessionId}>{children}</PopOutShell>
}
