import type { ReactNode } from 'react'

interface FloatingNoticesProps {
  readonly children: ReactNode
}

/**
 * The window's floating notices, one under another at the top right: a toast, the cards about
 * the Session Host and the desktop tools, and the GitHub star prompt. A notice of the whole app goes
 * here and never into the layout (`docs/agents/design.md`). They lie over the app and take no room
 * in it, so none moves the layout as it comes or goes, and none covers another. The column itself
 * takes no clicks, and it scrolls when a short window cannot hold them all, so every action stays
 * in reach. Its padding keeps the cards' shadows and close buttons inside what it clips.
 */
export function FloatingNotices({ children }: FloatingNoticesProps) {
  return (
    <div
      data-floating-notices=""
      className="pointer-events-none fixed inset-x-0 top-12 bottom-0 z-[9999] flex flex-col items-end gap-3 overflow-x-hidden overflow-y-auto px-5 pt-4 pb-5 *:shrink-0"
    >
      {children}
    </div>
  )
}

/**
 * The live region around one notice of the column. It exists before the notice does, so a screen
 * reader says its text when it appears; after that only what changed, never the whole card again.
 */
export function FloatingNoticeRegion({ children }: FloatingNoticesProps) {
  return (
    <div role="status" aria-atomic="false" className="contents">
      {children}
    </div>
  )
}
