import { cn } from '@/shared/lib/cn'

/** How close to the end a scroll has to come before the next page of Sessions is read. */
const SESSION_LOAD_MORE_THRESHOLD_PX = 240

/**
 * The list area of one sidebar section, which scrolls inside itself (ADR 0093).
 *
 * Pinned, Chats and Projects each have one, and no two lists of Sessions share one. They used to
 * share a single scroll area, because when only the project list scrolled, nine Pinned rows pushed
 * the projects out of reach in a windowed sidebar. That fix moved the problem to whichever section
 * came first. Now Pinned and Chats are bounded (`maxHeightPx`), Projects takes the spare height,
 * and the short-window rule (`lib/sidebar-section-layout.ts`) keeps Projects in reach; the sidebar
 * as a whole never scrolls.
 *
 * `onNearEnd` reads the next page of Sessions when the person scrolls close to the end of a list
 * that holds catalog rows, Chats or Projects.
 */
export function SidebarScroller({
  id,
  maxHeightPx,
  onNearEnd,
  className,
  children,
}: {
  /** For a heading that folds the list (`aria-controls`). */
  readonly id?: string
  /** The most the list grows to; none for a list that fills the height it is given. */
  readonly maxHeightPx?: number
  readonly onNearEnd?: () => void
  readonly className?: string
  readonly children: React.ReactNode
}) {
  return (
    <div
      id={id}
      className={cn('no-drag sidebar-scroll', className)}
      style={maxHeightPx === undefined ? undefined : { maxHeight: maxHeightPx }}
      onScroll={
        onNearEnd === undefined
          ? undefined
          : (event) => {
              const element = event.currentTarget
              const remaining = element.scrollHeight - element.scrollTop - element.clientHeight
              if (remaining < SESSION_LOAD_MORE_THRESHOLD_PX) onNearEnd()
            }
      }
    >
      {children}
    </div>
  )
}
