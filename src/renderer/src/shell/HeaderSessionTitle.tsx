import type { SessionId } from '@shared/types/brand'
import { SessionTitleInput, useSessionTitleRename } from '@/features/session-title'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'

const RENAME_HINT = 'Double-click, or press Enter, to rename'
const KEYBOARD_RENAME_HINT = 'Press Enter to rename'
const HEADER_TITLE_CLASS = 'min-w-0 truncate text-sm font-medium text-text-primary'

/**
 * The Session identity header's title; a double-click renames the selected Session in place.
 *
 * With `windowHandle`, in a header that is its window's handle (the Session pop-out's), the title
 * drags the window like the rest of the header. A drag region takes no pointer events, so there it
 * renames from the keyboard alone: Tab to it, then Enter or F2.
 */
export function HeaderSessionTitle({
  sessionId,
  title,
  windowHandle = false,
}: {
  readonly sessionId: SessionId | null
  readonly title: string
  readonly windowHandle?: boolean
}) {
  const rename = useSessionTitleRename(sessionId, title)
  const { returnFocusRef, start: startRename } = rename
  const titleClass = cn(HEADER_TITLE_CLASS, !windowHandle && 'no-drag')

  if (rename.isEditing) {
    return (
      <SessionTitleInput
        rename={rename}
        className="no-drag font-medium text-sm text-text-primary"
      />
    )
  }

  if (sessionId === null) {
    return (
      <span data-qa="header-session-title" className={titleClass} title={title}>
        {title}
      </span>
    )
  }

  return (
    <Button
      ref={returnFocusRef}
      variant="unstyled"
      type="button"
      data-qa="header-session-title"
      className={cn(titleClass, 'cursor-default text-left')}
      title={windowHandle ? title : `${title}\nDouble-click to rename`}
      aria-description={windowHandle ? KEYBOARD_RENAME_HINT : RENAME_HINT}
      {...(windowHandle ? {} : { onDoubleClick: startRename })}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'F2') return
        event.preventDefault()
        startRename()
      }}
    >
      {title}
    </Button>
  )
}
