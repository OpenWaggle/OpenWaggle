import type { SessionHostRestartProgress } from '@shared/types/session-host-restart'
import { UserX } from 'lucide-react'
import { useId } from 'react'
import { requestSessionHostRestart } from '@/shared/hooks/useStaleSessionHost'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { SessionHostNoticePlacement } from './SessionHostUnreachableNotice'

export const STALE_SESSION_HOST_MESSAGE =
  "OpenWaggle's Session Host still belongs to a login that ended, so git, GitHub and your accounts won't work."
const RESTART_SESSION_HOST_LABEL = 'Restart Session Host'

interface StaleSessionHostSectionProps extends SessionHostNoticePlacement {
  readonly restart: SessionHostRestartProgress
}

/**
 * Says the Session Host is stale (ADR 0109): the macOS login it started in has ended. Its one
 * action is the restart, which main asks about first when Runs are active; while it runs the
 * button shows it and cannot be pressed again. `SessionHostNotice` shows it inside its live region.
 */
export function StaleSessionHostSection({ placement, restart }: StaleSessionHostSectionProps) {
  const failureId = useId()
  const restarting = restart.state === 'restarting'
  const failure = restart.state === 'failed' ? restart.message : null
  return (
    <section
      aria-label="Session Host login"
      aria-describedby={failure ? failureId : undefined}
      className={cn(
        'flex shrink-0 items-start gap-3 border-warning/30 bg-warning/8 px-4 py-2.5 text-sm text-text-secondary',
        placement === 'top' ? 'border-b' : 'border-t',
      )}
    >
      <UserX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      {/* The action sits under the text on the left, clear of toasts at the top right. */}
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="break-words">{STALE_SESSION_HOST_MESSAGE}</p>
        {failure ? (
          <p id={failureId} role="alert" className="break-words font-medium text-warning">
            {failure}
          </p>
        ) : null}
        <Button
          variant="secondary"
          size="xs"
          radius="md"
          aria-disabled={restarting}
          aria-busy={restarting}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={() => {
            if (!restarting) requestSessionHostRestart()
          }}
        >
          {restarting ? 'Restarting Session Host…' : RESTART_SESSION_HOST_LABEL}
        </Button>
      </div>
    </section>
  )
}
