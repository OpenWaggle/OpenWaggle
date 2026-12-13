import { createContext, use, useState } from 'react'

/**
 * Whether the right sidebar's panel may move focus into itself when it mounts. A panel the user
 * picks takes focus; one a Session switch brings in leaves it where the user was typing.
 */
export const RightSidebarAutoFocusContext = createContext(true)

export function useRightSidebarAutoFocus() {
  return use(RightSidebarAutoFocusContext)
}

/**
 * False while the sidebar shows the panel that arrived with its Session (a switch, a launch or a
 * restored panel, ADR 0043), true once the panel changes within the same Session.
 */
export function usePanelAutoFocusAllowed(scopeKey: string | null, panelKey: string | null) {
  const [seen, setSeen] = useState({ scopeKey, panelKey, allowed: false })
  if (seen.scopeKey === scopeKey && seen.panelKey === panelKey) return seen.allowed
  const next = { scopeKey, panelKey, allowed: seen.scopeKey === scopeKey }
  setSeen(next)
  return next.allowed
}
