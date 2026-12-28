/**
 * What a Session Host restart says to the person (ADR 0110), in a terminal (`openwaggle host
 * restart`) or in the desktop app (the stale card, the macOS app menu and Settings). Both say the
 * same; each brings its own words for how to try again and what to do when a restart failed, so
 * the commands' bundle holds none of the app's.
 */
import { matchBy } from '@openwaggle/ts-match'
import type { SessionHostKillRefusal } from './session-host-kill'
import { SESSION_HOST_RESTART_EXIT_WAIT_MS } from './session-host-restart'
import type { SessionHostRestartOutcome } from './session-host-restart-types'

const MS_PER_SECOND = 1_000
const WAIT_SECONDS = SESSION_HOST_RESTART_EXIT_WAIT_MS / MS_PER_SECOND

/** The words that differ between a terminal and the desktop app's window. */
export interface SessionHostRestartWords {
  /** How to try again, as the end of a sentence. */
  readonly retry: string
  /** The start of the sentence that says how to find a process no restart could end. */
  readonly findIt: string
  /** The asking process itself runs in a macOS login that has ended. */
  readonly ownLoginEnded: string
  /** What follows a start that failed, with its leading space; empty for nothing. */
  readonly afterStartFailed: string
  /** What follows a killed process that is still there; ends the sentence. */
  readonly afterStillRunning: string
  /** What follows an old Host that still answers, with its leading space; empty for nothing. */
  readonly afterNotReplaced: string
}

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

/** The outcome in plain words, with what to do next when it failed. */
export function sessionHostRestartOutcomeText(
  outcome: SessionHostRestartOutcome,
  words: SessionHostRestartWords,
) {
  return matchBy(outcome, 'state')
    .with('restarted', ({ killed, stoppedRuns }) =>
      killed
        ? `Session Host restarted. It had not stopped ${WAIT_SECONDS} seconds after it was asked, so it was ended.${stoppedRunsNote(stoppedRuns)}`
        : `Session Host restarted.${stoppedRunsNote(stoppedRuns)}`,
    )
    .with('started', () => 'No Session Host was running; a new one started.')
    .with('cancelled', () => 'Restart cancelled; the Session Host keeps running.')
    .with('own-login-ended', () => words.ownLoginEnded)
    .with(
      'kill-refused',
      ({ reason }) =>
        `The Session Host had not stopped ${WAIT_SECONDS} seconds after it was asked, and it was not ended because ${KILL_REFUSALS[reason]}. ${words.findIt} with \`pgrep -fl host-boot.js\` and end it with \`kill <pid>\`, then ${words.retry}.`,
    )
    .with(
      'still-running',
      ({ processId }) =>
        `The Session Host (process ${processId}) was ended but is still there. Check it with \`ps -p ${processId}\`${words.afterStillRunning}`,
    )
    .with(
      'not-replaced',
      () =>
        `The Session Host that answers after the restart is still the old one.${words.afterNotReplaced}`,
    )
    .with(
      'start-failed',
      ({ detail }) =>
        `The old Session Host is gone, but a new one did not start: ${detail}${words.afterStartFailed}`,
    )
    .exhaustive()
}
