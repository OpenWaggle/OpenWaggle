/**
 * The paused desktop tools notice (ADR 0049, ADR 0079). It has two halves: the window's, when the
 * previous window closed without confirming that what it started had stopped, and the Session
 * Host's, for terminals it could not prove stopped. When both apply the notice says it once.
 */

/** Why the Session Host has terminals in doubt: it stopped unexpectedly, or an older version did. */
export type TerminalsPausedReason = 'unexpected-stop' | 'previous-version'

export interface DesktopToolsPaused {
  /** The window's half: browser previews, and what a Git operation may have left. */
  readonly window: boolean
  readonly terminals: TerminalsPausedReason | null
}

const UNAVAILABLE_WITH_WINDOW =
  'Sessions remain available and new terminals work, but browser previews, archiving or deleting sessions, and removing worktrees are unavailable.'
const STILL_RUNNING_EXAMPLES = 'such as a dev server, a file watcher, or a background job'

/** The window's half alone. */
export const WINDOW_PAUSED_NOTICE =
  'Desktop tools are paused. The previous OpenWaggle window closed without confirming that what it started had stopped. Sessions remain available, but browser previews, archiving or deleting sessions, and removing worktrees are unavailable. If no Git operation was interrupted, choose Recover desktop tools.'

const NOTICES = {
  window: WINDOW_PAUSED_NOTICE,
  'unexpected-stop': `Desktop tools are paused. Terminals that were running when OpenWaggle stopped unexpectedly may still be running. Archiving or deleting their sessions and removing their worktrees are unavailable. New terminals work. If nothing you started from those terminals is still running, ${STILL_RUNNING_EXAMPLES}, choose Recover desktop tools.`,
  'previous-version': `Desktop tools are paused. The previous OpenWaggle version closed without confirming that its terminals had stopped. Archiving or deleting sessions and removing worktrees are unavailable. New terminals work. If nothing you started from its terminals is still running, ${STILL_RUNNING_EXAMPLES}, choose Recover desktop tools.`,
  'window-and-unexpected-stop': `Desktop tools are paused. OpenWaggle stopped unexpectedly without confirming that what it started had stopped, and terminals that were running then may still be running. ${UNAVAILABLE_WITH_WINDOW} If no Git operation was interrupted and nothing you started from those terminals is still running, ${STILL_RUNNING_EXAMPLES}, choose Recover desktop tools.`,
  'window-and-previous-version': `Desktop tools are paused. The previous OpenWaggle version closed without confirming that what it started had stopped, including its terminals. ${UNAVAILABLE_WITH_WINDOW} If no Git operation was interrupted and nothing you started from its terminals is still running, ${STILL_RUNNING_EXAMPLES}, choose Recover desktop tools.`,
} as const

/** The notice for what is paused, or null when nothing is. */
export function desktopToolsPausedNotice(paused: DesktopToolsPaused) {
  if (paused.terminals === null) return paused.window ? NOTICES.window : null
  return paused.window ? NOTICES[`window-and-${paused.terminals}`] : NOTICES[paused.terminals]
}
