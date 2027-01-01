import type { IssueLinkedSession } from '@shared/types/issue-page'
import { useNavigate } from '@tanstack/react-router'
import { MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

const CONTROL_CLASS =
  'relative flex h-6 max-w-full items-center gap-1 rounded px-1 text-xs text-accent hover:bg-bg-hover'

function sessionsCountLabel(count: number) {
  return count === 1 ? '1 session' : `${String(count)} sessions`
}

export function IssueRowSessions({
  linked,
  tabbable,
}: {
  readonly linked: readonly IssueLinkedSession[]
  readonly tabbable: boolean
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const first = linked[0]
  if (first === undefined) return null

  const label = sessionsCountLabel(linked.length)
  const openSession = (session: IssueLinkedSession) => {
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
        <MessagesSquare aria-hidden="true" className="size-3 shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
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
          <MessagesSquare aria-hidden="true" className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{label}</span>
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
          <MessagesSquare aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
          <span className="min-w-0 flex-1 truncate">{session.title}</span>
        </Button>
      ))}
    </Popover>
  )
}
