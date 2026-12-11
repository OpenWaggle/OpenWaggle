import { SessionId } from '@shared/types/brand'
import type { UnreadableWindowRole, WindowRole } from '@shared/window-role-argument'
import { api } from './ipc'

const MAIN_WINDOW: WindowRole = { kind: 'main' }

let role: WindowRole | UnreadableWindowRole | null = null

/** The preload passes the Session id as text, to keep Effect out of the preload. */
function readWindowRole() {
  if (!('getWindowRole' in api)) return MAIN_WINDOW
  const argument = api.getWindowRole()
  if (argument.kind !== 'pop-out') return argument
  const popOut: WindowRole | UnreadableWindowRole = {
    kind: 'pop-out',
    sessionId: SessionId(argument.sessionId),
  }
  return popOut
}

/**
 * This window's role, which main passed to the preload when it opened the window: the main
 * window, or a Session pop-out with its Session (`docs/specs/session-pop-out.md`). Outside
 * Electron and in tests without a preload it is the main window. It never changes for the life of
 * the page: a reload keeps it and the URL cannot change it. A role that cannot be read is
 * `unreadable`, and the entry closes such a window (`main.tsx`).
 */
export function windowRole() {
  role ??= readWindowRole()
  return role
}

/** The Session this window shows on its own, or `null` in the main window. */
export function popOutSessionId() {
  const current = windowRole()
  return current.kind === 'pop-out' ? current.sessionId : null
}

export function isPopOutWindow() {
  return windowRole().kind === 'pop-out'
}
