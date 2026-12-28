import type { ReactNode } from 'react'

interface FloatingNoticesProps {
  readonly children: ReactNode
}

/**
 * The window's floating notices, one under another at the top right: a toast, the stale Session
 * Host's card and the GitHub star prompt. They lie over the app and take no room in it, so none
 * moves the layout as it comes or goes, and none covers another. The column itself takes no clicks.
 */
export function FloatingNotices({ children }: FloatingNoticesProps) {
  return (
    <div className="pointer-events-none fixed inset-x-5 top-16 z-[9999] flex flex-col items-end gap-3">
      {children}
    </div>
  )
}
