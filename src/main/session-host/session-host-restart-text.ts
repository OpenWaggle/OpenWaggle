/**
 * What a Session Host restart says to the person (ADR 0109), in a terminal (`openwaggle host
 * restart`) or in the desktop app (the stale banner, the macOS app menu and Settings). Both say the
 * same; only how to try again and what to do in a login that ended differ.
 */
import { OWN_LOGIN_ENDED_MESSAGE } from '@shared/domain/stale-session-host'
import { matchBy } from '@openwaggle/ts-match'
import type { SessionHostKillRefusal } from './session-host-kill'
import {
  SESSION_HOST_RESTART_EXIT_WAIT_MS,
  type SessionHostRestartOutcome,
} from './session-host-restart'

const MS_PER_SECOND = 1_000
const WAIT_SECONDS = SESSION_HOST_RESTART_EXIT_WAIT_MS / MS_PER_SECOND

/** Who reads it: the CLI's terminal, or the desktop app's window. */
export type SessionHostRestartAudience = 'terminal' | 'app'

const RETRY: Readonly<Record<SessionHostRestartAudience, string>> = {
  terminal: 'run openwaggle host restart again',
  app: 'choose Restart Session Host again',
}

/** The desktop app itself runs in a login that ended; Electron usually aborts there first. */
const APP_LOGIN_ENDED_MESSAGE =
  'OpenWaggle is running in a macOS login that has ended, so a Session Host it started would not work either. Quit OpenWaggle and open it again.'

const KILL_REFUSALS: Readonly<Record<SessionHostKillRefusal, string>> = {
  'no-record':
    'it left no process record, as a Session Host from an older version or one that could not write it does',
  'record-names-another-host': 'its process record names another Session Host',
  'start-time-unreadable': 'when its process started could not be read',
  'process-id-reused': 'its process id now belongs to another process',
  'lock-unreadable': 'whether it still holds the profile could not be read',
  'kill-refused': 'the system refused to end it',
}

/** What the restart question says about the Runs it stops; `null` when they cannot be counted. */
export function restartRunsPhrase(activeRuns: number | null) {
  if (activeRuns === null) {
    return 'The Session Host does not answer, so its agent runs cannot be counted; any it has'
  }
  return activeRuns === 1
    ? '1 agent run is still working; it'
    : `${activeRuns} agent runs are still working; they`
}

function stoppedRunsNote(stoppedRuns: number | null) {
  if (stoppedRuns === null || stoppedRuns === 0) return ''
  return stoppedRuns === 1
    ? ' 1 agent run was stopped.'
    : ` ${stoppedRuns} agent runs were stopped.`
}

/** The start failed; the desktop app goes on trying in the background, the CLI does not. */
function startFailedText(detail: string, audience: SessionHostRestartAudience) {
  const failed = `The old Session Host is gone, but a new one did not start: ${detail}`
  return audience === 'app'
    ? `${failed} OpenWaggle keeps trying to start one. If it has not after a minute, quit OpenWaggle and open it again.`
    : failed
}

/** The outcome in plain words, with what to do next when it failed. */
export function sessionHostRestartOutcomeText(
  outcome: SessionHostRestartOutcome,
  audience: SessionHostRestartAudience,
) {
  const retry = RETRY[audience]
  return matchBy(outcome, 'state')
    .with('restarted', ({ killed, stoppedRuns }) =>
      killed
        ? `Session Host restarted. It had not stopped ${WAIT_SECONDS} seconds after it was asked, so it was ended.${stoppedRunsNote(stoppedRuns)}`
        : `Session Host restarted.${stoppedRunsNote(stoppedRuns)}`,
    )
    .with('started', () => 'No Session Host was running; a new one started.')
    .with('cancelled', () => 'Restart cancelled; the Session Host keeps running.')
    .with('own-login-ended', () =>
      audience === 'app' ? APP_LOGIN_ENDED_MESSAGE : OWN_LOGIN_ENDED_MESSAGE,
    )
    .with(
      'kill-refused',
      ({ reason }) =>
        `The Session Host had not stopped ${WAIT_SECONDS} seconds after it was asked, and it was not ended because ${KILL_REFUSALS[reason]}. Find it with \`pgrep -fl host-boot.js\` and end it with \`kill <pid>\`, then ${retry}.`,
    )
    .with('still-running', ({ processId }) =>
      audience === 'app'
        ? `The Session Host (process ${processId}) was ended but is still there. Check it with \`ps -p ${processId}\` in a terminal, and once it is gone, ${retry}.`
        : `The Session Host (process ${processId}) was ended but is still there. Check it with \`ps -p ${processId}\`.`,
    )
    .with('not-replaced', () =>
      audience === 'app'
        ? `The Session Host that answers after the restart is still the old one. Wait a moment, then ${retry}.`
        : 'The Session Host that answers after the restart is still the old one.',
    )
    .with('start-failed', ({ detail }) => startFailedText(detail, audience))
    .exhaustive()
}
