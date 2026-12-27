import { OWN_LOGIN_ENDED_MESSAGE, type UserLookupResult } from '@shared/domain/stale-session-host'
import { matchBy } from '@openwaggle/ts-match'
import { openLinePrompt } from './adapters/terminal-io/terminal-io'
import { CliError, refuseEndedLogin } from './cli-error'
import { writeCliStdout } from './cli-stdout'
import { validateCommandCliOptions } from './command-cli-option-contract'
import { env } from './env'
import { refuseAccessProfile } from './host-cli-stop-options'
import { openPromptTerminal, type PromptTerminal } from './host-update-prompt'
import {
  type LocalSessionCliClientInput,
  prepareLocalSessionCliClientInput,
} from './local-session-cli-client'
import { hasFlag, type ParsedArguments, parseMcpCliArguments } from './mcp-cli-arguments'
import { SESSION_CLI_EXIT, sessionCliExitCodeForError } from './session-cli-exit-status'
import { restartSessionHost } from './session-host/session-host-restart'
import {
  serviceHostRestart,
  sessionHostRestartDependencies,
} from './session-host/session-host-restart-client'
import {
  restartRunsPhrase,
  sessionHostRestartOutcomeText,
  type SessionHostRestartWords,
} from './session-host/session-host-restart-text'
import type { SessionHostRestartOutcome } from './session-host/session-host-restart-types'
import { lookUpOwnUser } from './session-host/session-host-user-lookup'
import { sessionsCliResponseText, writeSessionsCliError } from './sessions-cli-output'

const RESTART_ANSWERS: ReadonlySet<string> = new Set(['y', 'yes'])

/**
 * Asks whether to restart the Session Host now, which stops its active agent Runs. There is no
 * "when idle": those Runs already fail on git and GitHub (ADR 0109). Only `y` or `yes` restarts; Ctrl-C,
 * Ctrl-D, the end of input or any other answer cancels. Without a terminal the caller refuses
 * first, so this always has one.
 */
export async function askRestartConfirmation(activeRuns: number | null, terminal: PromptTerminal) {
  const question = `${restartRunsPhrase(activeRuns)} will stop. Restart the Session Host now [y], or cancel [N]? `
  const prompt = openLinePrompt(terminal)
  try {
    const answer = await prompt.askLine(question)
    return answer.kind === 'line' && RESTART_ANSWERS.has(answer.text.trim().toLowerCase())
  } finally {
    prompt.close()
    terminal.close()
  }
}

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

export const defaultHostRestartCliDependencies: HostRestartCliDependencies = {
  lookUpOwnUser: () => lookUpOwnUser(),
  prepareClientInput: (parsed) => prepareLocalSessionCliClientInput(parsed),
  openTerminal: openPromptTerminal,
  ask: askRestartConfirmation,
  restart: async (input) => {
    const restartService = await serviceHostRestart()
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

const TERMINAL_WORDS: SessionHostRestartWords = {
  retry: 'run openwaggle host restart again',
  findIt: 'Find it',
  ownLoginEnded: OWN_LOGIN_ENDED_MESSAGE,
  afterStartFailed: '',
  afterStillRunning: '.',
  afterNotReplaced: '',
}

export function formatHostRestartOutcome(outcome: SessionHostRestartOutcome) {
  return sessionHostRestartOutcomeText(outcome, TERMINAL_WORDS)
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

/** `openwaggle host restart [--yes] [--json]` (ADR 0109). */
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
