import type { SessionHostRestartProgress } from '@shared/types/session-host-restart'
import { UserX } from 'lucide-react'
import { useId, useState } from 'react'
import { requestSessionHostRestart } from '@/shared/hooks/useStaleSessionHost'
import { Button } from '@/shared/ui/Button'
import { FloatingNoticeCard } from './FloatingNoticeCard'

export const STALE_SESSION_HOST_MESSAGE =
  "OpenWaggle's Session Host still belongs to a login that ended, so git, GitHub and your accounts won't work."
const RESTART_SESSION_HOST_LABEL = 'Restart Session Host'

interface StaleSessionHostCardProps {
  readonly restart: SessionHostRestartProgress
}

/**
 * The stale Session Host's floating card. Its action is the restart, which main asks about first
 * when Runs are active; while it runs the button shows it and cannot be pressed again. Closing the
 * card leaves Settings > General, which still says the Host is stale, and the macOS app menu.
 */
export function StaleSessionHostCard({ restart }: StaleSessionHostCardProps) {
  const [closed, setClosed] = useState(false)
  const failureId = useId()
  if (closed) return null
  const restarting = restart.state === 'restarting'
  const failure = restart.state === 'failed' ? restart.message : null
  return (
    <FloatingNoticeCard
      label="Session Host login"
      tone="warning"
      icon={<UserX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />}
      describedBy={failure ? failureId : null}
      close={{ onClose: () => setClosed(true) }}
      action={
        <Button
          variant="primary"
          size="sm"
          aria-disabled={restarting}
          aria-busy={restarting}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={() => {
            if (!restarting) requestSessionHostRestart()
          }}
        >
          {restarting ? 'Restarting Session Host…' : RESTART_SESSION_HOST_LABEL}
        </Button>
      }
    >
      <p className="break-words">{STALE_SESSION_HOST_MESSAGE}</p>
      {failure ? (
        <p id={failureId} role="alert" className="break-words font-medium text-warning">
          {failure}
        </p>
      ) : null}
    </FloatingNoticeCard>
  )
}
