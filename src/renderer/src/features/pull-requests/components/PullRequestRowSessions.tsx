import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { useNavigate } from '@tanstack/react-router'
import { Eye, MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

function sessions(count: number) {
  return count === 1 ? '1 session' : `${String(count)} sessions`
}

/** "1 session", "watched by 1 session", or "3 sessions, 1 watching". */
export function linkedSessionsLabel(linked: readonly ChangeRequestLinkedSession[]) {
  const watching = linked.filter((session) => session.watching).length
  if (watching === 0) return sessions(linked.length)
  if (watching === linked.length) return `watched by ${sessions(watching)}`
  return `${sessions(linked.length)}, ${String(watching)} watching`
}

/**
 * Positioned and after the row's button, so it paints over the button's cover; no z-index, so the
 * sticky group heading (`z-10`) covers it when the rows scroll beneath.
 */
const CONTROL_CLASS =
  'relative flex h-6 max-w-full items-center gap-1 rounded px-1 text-xs text-accent hover:bg-bg-hover'

/**
 * The Sessions working on a row's request (story 37), on the row's last line: one opens at once,
 * several open a small menu of their titles. Nothing for a request no Session links.
 */
export function PullRequestRowSessions({
  linked,
  tabbable,
}: {
  readonly linked: readonly ChangeRequestLinkedSession[]
  /** Reached by Tab only from the row Tab reaches, so the list stays one stop. */
  readonly tabbable: boolean
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const first = linked[0]
  if (first === undefined) return null
  const label = linkedSessionsLabel(linked)
  const Icon = linked.some((session) => session.watching) ? Eye : MessagesSquare
  const content = (
    <>
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </>
  )
  const openSession = (session: ChangeRequestLinkedSession) => {
    setOpen(false)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: String(session.sessionId) } })
  }

  if (linked.length === 1) {
    return (
      <Button
        variant="unstyled"
        tabIndex={tabbable ? 0 : -1}
        title={`Open ${first.title}`}
        aria-label={`${label}: open ${first.title}`}
        onClick={() => openSession(first)}
        className={CONTROL_CLASS}
      >
        {content}
      </Button>
    )
  }
  return (
    <Popover
      escapeClipping
      open={open}
      onOpenChange={setOpen}
      placement="bottom-start"
      role="menu"
      ariaLabel="Linked sessions"
      className="w-64 py-1"
      trigger={
        <Button
          variant="unstyled"
          tabIndex={tabbable ? 0 : -1}
          onClick={() => setOpen(!open)}
          className={CONTROL_CLASS}
        >
          {content}
        </Button>
      }
    >
      {linked.map((session) => (
        <Button
          key={session.sessionId}
          variant="row"
          size="xs"
          radius="none"
          role="menuitem"
          title={session.title}
          onClick={() => openSession(session)}
          className="min-h-7 gap-2 px-3"
        >
          {session.watching ? (
            <Eye aria-label="Watching" role="img" className="size-3 shrink-0 text-accent" />
          ) : (
            <MessagesSquare aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
          )}
          <span className="min-w-0 flex-1 truncate">{session.title}</span>
        </Button>
      ))}
    </Popover>
  )
}
