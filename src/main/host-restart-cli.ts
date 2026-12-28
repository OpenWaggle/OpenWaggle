import { OWN_LOGIN_ENDED_MESSAGE, type UserLookupResult } from '@shared/domain/stale-session-host'
import { matchBy } from '@openwaggle/ts-match'
import { CliError } from './cli-error'
import { refuseEndedLogin } from './cli-own-login'
import { writeCliStdout } from './cli-stdout'
import { validateCommandCliOptions } from './command-cli-option-contract'
import { env } from './env'
import { refuseAccessProfile } from './host-cli-stop-options'
import { askRestartConfirmation, restartRunsPhrase } from './host-restart-prompt'
import { openPromptTerminal, type PromptTerminal } from './host-update-prompt'
import {
  type LocalSessionCliClientInput,
  prepareLocalSessionCliClientInput,
} from './local-session-cli-client'
import { hasFlag, type ParsedArguments, parseMcpCliArguments } from './mcp-cli-arguments'
import { SESSION_CLI_EXIT, sessionCliExitCodeForError } from './session-cli-exit-status'
import type { SessionHostKillRefusal } from './session-host/session-host-kill'
import {
  restartSessionHost,
  SESSION_HOST_RESTART_EXIT_WAIT_MS,
} from './session-host/session-host-restart'
import type { SessionHostRestartOutcome } from './session-host/session-host-restart-types'
import { sessionHostRestartDependencies } from './session-host/session-host-restart-client'
import { lookUpOwnUser } from './session-host/session-host-user-lookup'
import { sessionsCliResponseText, writeSessionsCliError } from './sessions-cli-output'

const MS_PER_SECOND = 1_000

export interface HostRestartCliDependencies {
  readonly lookUpOwnUser: () => Promise<UserLookupResult>
  readonly prepareClientInput: (parsed: ParsedArguments) => Promise<LocalSessionCliClientInput>
  readonly openTerminal: () => PromptTerminal | null
  readonly ask: (activeRuns: number | null, terminal: PromptTerminal) => Promise<boolean>
  /** Restarts the Host through `client`, asking `confirmRuns` about active Runs. */
  readonly restart: (input: {
    readonly client: LocalSessionCliClientInput
    readonly lookUpOwnUser: () => Promise<UserLookupResult>
    readonly confirmRuns: (activeRuns: number | null) => Promise<boolean>
  }) => Promise<SessionHostRestartOutcome>
  readonly writeStdout: (text: string) => Promise<void>
}

/** On Linux, a Host a systemd user service runs is restarted by systemd (ADR 0110). */
async function serviceRestart() {
  if (process.platform !== 'linux') return undefined
  const { serviceHostRestarter } = await import('./adapters/server-cli/service-host-restart')
  return serviceHostRestarter()
}

export const defaultHostRestartCliDependencies: HostRestartCliDependencies = {
  lookUpOwnUser: () => lookUpOwnUser(),
  prepareClientInput: (parsed) => prepareLocalSessionCliClientInput(parsed),
  openTerminal: openPromptTerminal,
  ask: askRestartConfirmation,
  restart: async (input) => {
    const restartService = await serviceRestart()
    return restartSessionHost({
      ...sessionHostRestartDependencies(input.client, {
        confirmRuns: input.confirmRuns,
        ...(restartService ? { restartService } : {}),
      }),
      lookUpOwnUser: input.lookUpOwnUser,
    })
  },
  writeStdout: writeCliStdout,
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

const WAIT_SECONDS = SESSION_HOST_RESTART_EXIT_WAIT_MS / MS_PER_SECOND

function stoppedRunsNote(stoppedRuns: number | null) {
  if (stoppedRuns === null || stoppedRuns === 0) return ''
  return stoppedRuns === 1
    ? ' 1 agent run was stopped.'
    : ` ${stoppedRuns} agent runs were stopped.`
}

export function formatHostRestartOutcome(outcome: SessionHostRestartOutcome) {
  return matchBy(outcome, 'state')
    .with('restarted', ({ killed, stoppedRuns }) =>
      killed
        ? `Session Host restarted. It had not stopped ${WAIT_SECONDS} seconds after it was asked, so it was ended.${stoppedRunsNote(stoppedRuns)}`
        : `Session Host restarted.${stoppedRunsNote(stoppedRuns)}`,
    )
    .with('started', () => 'No Session Host was running; a new one started.')
    .with('cancelled', () => 'Restart cancelled; the Session Host keeps running.')
    .with('own-login-ended', () => OWN_LOGIN_ENDED_MESSAGE)
    .with(
      'kill-refused',
      ({ reason }) =>
        `The Session Host had not stopped ${WAIT_SECONDS} seconds after it was asked, and it was not ended because ${KILL_REFUSALS[reason]}. Find it with \`pgrep -fl host-boot.js\` and end it with \`kill <pid>\`, then run openwaggle host restart again.`,
    )
    .with(
      'still-running',
      ({ processId }) =>
        `The Session Host (process ${processId}) was ended but is still there. Check it with \`ps -p ${processId}\`.`,
    )
    .with(
      'not-replaced',
      () => 'The Session Host that answers after the restart is still the old one.',
    )
    .with(
      'start-failed',
      ({ detail }) => `The old Session Host is gone, but a new one did not start: ${detail}`,
    )
    .exhaustive()
}

function exitCodeFor(outcome: SessionHostRestartOutcome) {
  return matchBy(outcome, 'state')
    .with('restarted', 'started', () => SESSION_CLI_EXIT.SUCCESS)
    .with('cancelled', 'kill-refused', 'not-replaced', () => SESSION_CLI_EXIT.CONFLICT)
    .with('still-running', () => SESSION_CLI_EXIT.TIMEOUT)
    .with('own-login-ended', 'start-failed', () => SESSION_CLI_EXIT.HOST_UNAVAILABLE)
    .exhaustive()
}

/** Asks on the terminal, or with `--yes` does not ask; without either a restart is refused. */
function runConfirmation(parsed: ParsedArguments, dependencies: HostRestartCliDependencies) {
  return async (activeRuns: number | null) => {
    if (hasFlag(parsed, 'yes')) return true
    const terminal = dependencies.openTerminal()
    if (!terminal) {
      throw new CliError(
        'conflict',
        `${restartRunsPhrase(activeRuns)} would stop, and there is no terminal to ask on. Pass --yes to restart anyway.`,
      )
    }
    return dependencies.ask(activeRuns, terminal)
  }
}

/** `openwaggle host restart [--yes] [--json]` (ADR 0110). */
export async function runHostRestart(
  args: readonly string[],
  dependencies: HostRestartCliDependencies = defaultHostRestartCliDependencies,
  profile: string | undefined = env.OPENWAGGLE_PROFILE,
) {
  const parsed = parseMcpCliArguments(args)
  const json = hasFlag(parsed, 'json')
  try {
    validateCommandCliOptions({
      surface: 'OpenWaggle host',
      route: 'restart',
      arguments: parsed,
      optionsByRoute: { restart: ['yes', 'json'] },
      booleanOptions: new Set(['yes', 'json']),
      argumentsByRoute: { restart: { minimum: 0, maximum: 0 } },
    })
    // First: in a shell of an ended login nothing else can work, agent or not.
    const own = await refuseEndedLogin(dependencies.lookUpOwnUser)
    refuseAccessProfile(profile, 'host restart')
    const client = await dependencies.prepareClientInput(parsed)
    const outcome = await dependencies.restart({
      client,
      lookUpOwnUser: () => Promise.resolve(own),
      confirmRuns: runConfirmation(parsed, dependencies),
    })
    if (outcome.state === 'own-login-ended') {
      throw new CliError('host_unavailable', OWN_LOGIN_ENDED_MESSAGE)
    }
    await dependencies.writeStdout(
      json
        ? sessionsCliResponseText('host restart', outcome, true)
        : `${formatHostRestartOutcome(outcome)}\n`,
    )
    return exitCodeFor(outcome)
  } catch (error) {
    return sessionCliExitCodeForError(writeSessionsCliError(error, json))
  }
}
