import type { SessionHostRestartProgress } from '@shared/types/session-host-restart'
import { matchBy } from '@openwaggle/ts-match'
import { Loader2, RotateCcw } from 'lucide-react'
import { requestSessionHostRestart, useStaleSessionHost } from '@/shared/hooks/useStaleSessionHost'
import { Button } from '@/shared/ui/Button'

const ROW_DESCRIPTION =
  'Ends the Session Host and starts a new one from this login. Active agent runs stop, and nothing resumes on its own.'
const STALE_DESCRIPTION =
  "The Session Host still belongs to a login that ended, so git, GitHub and your accounts won't work. Restart it to fix that."

/** What the row says under its label: a restart under way or its failure win over staleness. */
function subtitle(stale: boolean, restart: SessionHostRestartProgress) {
  const quiet = stale
    ? { text: STALE_DESCRIPTION, className: 'text-warning' }
    : { text: ROW_DESCRIPTION, className: 'text-text-tertiary' }
  return matchBy(restart, 'state')
    .with('restarting', () => ({ text: 'Restarting…', className: 'text-text-tertiary' }))
    .with('failed', ({ message }) => ({ text: message, className: 'text-warning' }))
    .with('restarted', ({ message }) =>
      stale ? quiet : { text: message, className: 'text-success' },
    )
    .with('idle', () => quiet)
    .exhaustive()
}

/**
 * Settings > General > Session Host (ADR 0109): the same Restart Session Host as the stale banner
 * and the macOS app menu, and the only place for it on Windows and Linux. It restarts the Host
 * of this computer, the one the window attaches to.
 */
export function SessionHostRestartSetting() {
  const { stale, restart } = useStaleSessionHost()
  const restarting = restart.state === 'restarting'
  const shown = subtitle(stale, restart)
  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Session Host</h3>
      <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-text-primary">Restart Session Host</div>
          <div
            role={restart.state === 'failed' ? 'alert' : undefined}
            className={`mt-0.5 break-words text-xs ${shown.className}`}
          >
            {shown.text}
          </div>
        </div>
        <Button
          variant="secondary"
          size="xs"
          aria-disabled={restarting}
          aria-busy={restarting}
          onClick={() => {
            if (!restarting) requestSessionHostRestart()
          }}
          className="h-7 shrink-0 border-border-light bg-bg-secondary text-text-secondary hover:bg-bg-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        >
          {restarting ? (
            <Loader2 aria-hidden="true" className="size-3 animate-spin" />
          ) : (
            <RotateCcw aria-hidden="true" className="size-3" />
          )}
          {restarting ? 'Restarting…' : 'Restart'}
        </Button>
      </div>
    </div>
  )
}
