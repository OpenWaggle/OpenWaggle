import type { SessionHostRestartProgress } from '@shared/types/session-host-restart'
import { UserX, X } from 'lucide-react'
import { useId, useState } from 'react'
import { requestSessionHostRestart } from '@/shared/hooks/useStaleSessionHost'
import { Button } from '@/shared/ui/Button'

export const STALE_SESSION_HOST_MESSAGE =
  "OpenWaggle's Session Host still belongs to a login that ended, so git, GitHub and your accounts won't work."
const RESTART_SESSION_HOST_LABEL = 'Restart Session Host'
const CLOSE_ICON_STROKE_WIDTH = 2.25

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
    <section
      aria-label="Session Host login"
      aria-describedby={failure ? failureId : undefined}
      data-stale-session-host=""
      // Opaque, as a toast is, so what lies under it does not read through. Its margin clears the
      // right panel's rail, and its width is capped in globals.css.
      className="pointer-events-auto relative mr-9 w-full rounded-lg border border-warning/40 bg-[color-mix(in_oklab,var(--color-bg-tertiary)_90%,var(--color-warning)_10%)] px-3.5 py-3 text-sm text-text-secondary shadow-xl animate-in fade-in slide-in-from-right-4 duration-300 motion-reduce:animate-none"
    >
      <div className="absolute -right-2 -top-2 z-10">
        <Button
          variant="unstyled"
          type="button"
          aria-label="Dismiss notification"
          onClick={() => setClosed(true)}
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border-light bg-bg-tertiary text-text-tertiary shadow-sm transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          <X aria-hidden="true" className="size-3" strokeWidth={CLOSE_ICON_STROKE_WIDTH} />
        </Button>
      </div>
      <div className="flex items-start gap-2">
        <UserX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1 space-y-1.5 pr-2">
          <p className="break-words">{STALE_SESSION_HOST_MESSAGE}</p>
          {failure ? (
            <p id={failureId} role="alert" className="break-words font-medium text-warning">
              {failure}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-2.5 flex justify-end">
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
      </div>
    </section>
  )
}
