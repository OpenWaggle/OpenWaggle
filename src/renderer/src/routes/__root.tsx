import { createRootRouteWithContext, Outlet } from '@tanstack/react-router'
import { guardMainWindowNavigation, useMainWindowSessionPopOut } from '@/features/session-pop-out'
import type { OpenWaggleRouterContext } from '@/router-context'
import { popOutSessionId } from '@/shared/lib/window-role'
import {
  useMainWindowNavigationRequests,
  useOpenProjectRequests,
  useOpenSessionLinkRequests,
  WorkspaceShell,
} from '@/shell'
import { guardPopOutNavigation, usePopOutWindowElement } from './-pop-out-window'

/**
 * The window's role picks its guard and its shell (`docs/specs/session-pop-out.md`). It never
 * changes for the life of the page, so each window keeps one of each.
 */
const poppedOutSessionId = popOutSessionId()
const guardNavigation =
  poppedOutSessionId === null
    ? guardMainWindowNavigation
    : guardPopOutNavigation(poppedOutSessionId)

export const Route = createRootRouteWithContext<OpenWaggleRouterContext>()({
  beforeLoad: ({ location, preload }) => guardNavigation({ location, preload }),
  component: poppedOutSessionId === null ? MainWindowRootView : PopOutRootView,
})

/** Only the main window takes Session links, project requests and the pop-out's locations. */
function MainWindowRootView() {
  useMainWindowSessionPopOut()
  useOpenProjectRequests()
  useOpenSessionLinkRequests()
  useMainWindowNavigationRequests()
  return (
    <WorkspaceShell>
      <Outlet />
    </WorkspaceShell>
  )
}

/** A Session pop-out shows its own Session, whatever the route; the route only guards. */
function PopOutRootView() {
  return usePopOutWindowElement()
}
