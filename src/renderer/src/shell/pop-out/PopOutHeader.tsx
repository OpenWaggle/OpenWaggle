import type { SessionId } from '@shared/types/brand'
import { useRouterState } from '@tanstack/react-router'
import { ArrowLeftToLine } from 'lucide-react'
import { useEffect } from 'react'
import { useChat } from '@/features/chat/hooks'
import { useGit } from '@/features/git/hooks'
import { returnPoppedOutSession } from '@/features/session-pop-out/lib'
import { isSessionSummaryPanelShown, useSessionSummaryUIStore } from '@/features/session-summary'
import { useSessions } from '@/features/sessions/hooks'
import { useWindowWidthAtLeast } from '@/shared/hooks/useWindowWidthAtLeast'
import { cn } from '@/shared/lib/cn'
import { usesAppleShortcuts } from '@/shared/lib/shortcut-display'
import { Button } from '@/shared/ui/Button'
import { activeSessionRunningWorkerCount } from '../active-session-running-workers'
import { SessionSummaryButton } from '../HeaderControls'
import {
  HeaderSessionIdentity,
  HeaderSessionPlace,
  headerSessionIdentity,
} from '../HeaderSessionIdentity'
import { HeaderSessionTitle } from '../HeaderSessionTitle'

/** From about 560px at 100% (decision 15), the branch and project join the title. */
export const POP_OUT_HEADER_PLACE_REM = 35

/**
 * Where Return to app keeps its words: everything in the header but the title takes 13.6rem with
 * them, so from 20rem the title keeps at least 6.4rem beside them, more than its first word. That
 * is every pop-out, whose narrowest is 420px at 125%, 21rem: there the words are the one control a
 * new user must find, beside a truncated title. Narrower, a phone's width at 100%, the button is
 * its icon alone, named and with a tooltip.
 */
export const POP_OUT_RETURN_LABEL_REM = 20

/** The Session's title, from its detail or, until that arrives, the catalog. */
function usePopOutTitle(sessionId: SessionId) {
  const { activeSession } = useChat()
  const { sessions } = useSessions()
  if (activeSession?.id === sessionId) return activeSession.title
  return sessions.find((session) => session.id === sessionId)?.title ?? 'Session'
}

/**
 * The window's title is the Session's, so Mission Control and the taskbar name it. Electron
 * follows the page title, and a rename follows with it.
 */
function useWindowTitle(title: string) {
  useEffect(() => {
    document.title = title
  }, [title])
}

/** A Queen's or Worker's second line, as the main header has it. */
function usePopOutSessionIdentity(sessionId: SessionId) {
  const { activeSessionTree, archivedSessions, sessions } = useSessions()
  const treeSession = activeSessionTree?.session
  return headerSessionIdentity(
    [...(treeSession ? [treeSession] : []), ...sessions, ...archivedSessions],
    sessionId,
    activeSessionRunningWorkerCount({
      activeSessionId: sessionId,
      sessions,
      archivedSessions,
      treeSession,
    }),
  )
}

/**
 * The Session Summary's toggle, where the Summary docks: from 752px, where the chat keeps its
 * minimum width beside it (`use-session-summary-space.ts`). Narrower, the main window would float
 * the Summary over the chat; the pop-out shows no toggle there (decision 15).
 */
function PopOutSummaryToggle({ sessionId }: { readonly sessionId: SessionId }) {
  const key = String(sessionId)
  const panel = useSessionSummaryUIStore((state) => state.panels[key])
  const togglePanel = useSessionSummaryUIStore((state) => state.togglePanel)
  if (panel?.available !== true || panel.autoHidden) return null
  return (
    <SessionSummaryButton
      open={isSessionSummaryPanelShown(key, panel)}
      panelId={`session-summary-${key}`}
      suppressed={false}
      onToggle={() => togglePanel(key)}
    />
  )
}

/**
 * The pop-out's header (`docs/specs/session-pop-out.md`, decision 15). It adapts to the window:
 * the title and Return to app always; the branch and project from about 560px; the Session Summary
 * toggle where the Summary docks. A Queen or Worker keeps its Hive line, whose Running Workers
 * return the Session with the Hive panel open.
 *
 * On macOS, the window's only title bar, it is the window's handle: room on its left for the
 * traffic lights, which do not scale with the interface, and all of it drags the window but its
 * controls (Return to app, the Summary toggle, Running Workers, and the title's field while
 * renaming). In the smallest pop-out a truncated title filled nearly all the bar between the
 * traffic lights and Return to app, and kept out of the drag region, it left the window a few small
 * places to drag it by. The title renames from the keyboard there (`windowHandle`). On Windows and
 * Linux the window's own title bar drags it, and the header is the main window's: its title
 * renames on a double-click.
 */
export function PopOutHeader({ sessionId }: { readonly sessionId: SessionId }) {
  const title = usePopOutTitle(sessionId)
  useWindowTitle(title)
  // Where the pop-out is in the Session tree, so the main window opens the Session there.
  const shownSearch = useRouterState({ select: (state) => state.resolvedLocation?.searchStr ?? '' })
  const showsPlace = useWindowWidthAtLeast(POP_OUT_HEADER_PLACE_REM)
  const labelsReturn = useWindowWidthAtLeast(POP_OUT_RETURN_LABEL_REM)
  const branchName = useGit().status?.branch ?? null
  const projectPath = useChat().activeSession?.projectPath ?? null
  const identity = usePopOutSessionIdentity(sessionId)
  const windowHandle = usesAppleShortcuts()
  return (
    <header
      data-qa="pop-out-header"
      // With touch its buttons get the chat's 40px hit areas (`globals.css`).
      data-pop-out-header=""
      className={cn(
        'drag-region flex shrink-0 items-center gap-2 border-b border-border bg-bg pr-3',
        windowHandle ? 'pl-20' : 'pl-3',
        identity ? 'h-14' : 'h-12',
      )}
    >
      <div className="min-w-0 flex-1 overflow-hidden whitespace-nowrap">
        <div className="flex min-w-0 items-center gap-2" data-qa="pop-out-header-main">
          <HeaderSessionTitle
            key={String(sessionId)}
            sessionId={sessionId}
            title={title}
            windowHandle={windowHandle}
          />
          {showsPlace ? (
            <HeaderSessionPlace
              branchName={branchName}
              projectPath={projectPath}
              windowHandle={windowHandle}
            />
          ) : null}
        </div>
        {identity ? (
          <HeaderSessionIdentity
            sessionIdentity={identity}
            indented={false}
            windowHandle={windowHandle}
          />
        ) : null}
      </div>
      <PopOutSummaryToggle sessionId={sessionId} />
      <Button
        variant="secondary"
        size="none"
        radius="sm"
        data-qa="pop-out-return"
        className={cn(
          'no-drag h-7 shrink-0 gap-1.5 border-button-border text-xs',
          labelsReturn ? 'px-2' : 'w-7 justify-center',
        )}
        onClick={() => void returnPoppedOutSession(sessionId, shownSearch)}
        {...(labelsReturn ? {} : { 'aria-label': 'Return to app', title: 'Return to app' })}
      >
        <ArrowLeftToLine aria-hidden="true" className="size-3.5 text-text-secondary" />
        {labelsReturn ? 'Return to app' : null}
      </Button>
    </header>
  )
}
