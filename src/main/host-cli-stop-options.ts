import { CliError } from './cli-error'
import { CommandCliUsageError } from './command-cli-option-contract'
import { hasFlag, option, type ParsedArguments } from './mcp-cli-arguments'
import { positiveInteger } from './sessions-cli-arguments'

/** How long `host stop --wait` waits by default. */
export const HOST_STOP_DEFAULT_TIMEOUT_MS = 120_000

/** `host stop` and `host restart` need the local user's authority, which a profile never has. */
export function refuseAccessProfile(
  profile: string | undefined,
  command: 'host stop' | 'host restart' = 'host stop',
) {
  if (!profile) return
  throw new CliError(
    'authorization',
    `'${command}' requires the local user's authorization and cannot use an access profile. Unset OPENWAGGLE_PROFILE and try again.`,
  )
}

/** `--if-idle` changes only the update stop, the one stop that asks about active Runs. */
export function refuseIfIdleWithoutUpdate(parsed: ParsedArguments) {
  if (!parsed.options.has('if-idle')) return
  throw new CommandCliUsageError(
    '--if-idle requires --update; a plain stop never asks about active Runs, it lets them finish.',
  )
}

/** How long `--wait` waits, or `undefined` without `--wait`. Checked before the Host is asked. */
export function waitTimeout(parsed: ParsedArguments) {
  if (!hasFlag(parsed, 'wait')) {
    if (parsed.options.has('timeout-ms')) {
      throw new CommandCliUsageError('--wait must be given to use --timeout-ms.')
    }
    return undefined
  }
  const timeoutMs = option(parsed, 'timeout-ms')
  return timeoutMs ? positiveInteger(timeoutMs, '--timeout-ms') : HOST_STOP_DEFAULT_TIMEOUT_MS
}

/**
 * Why a host command does not run here. The standalone build's Node entry starts `host run`
 * before it reaches the command line (`node-entry-invocation.ts`), so it comes here only with
 * options, or in the desktop app's binary.
 */
export function unsupportedHostCommand(command: string, rest: readonly string[]) {
  if (command !== 'run') {
    return `Unsupported OpenWaggle host command: ${command}. Expected status, start, stop, restart or run.`
  }
  if (rest.length > 0) return `openwaggle host run takes no options; got ${rest.join(' ')}.`
  return 'openwaggle host run is for the standalone Session Host for Linux servers; this OpenWaggle starts its Host on demand. Use openwaggle host start to start it now.'
}

/** `host run`, which only the standalone Session Host for Linux servers runs (ADR 0095). */
export const HOST_RUN_USAGE = `
  openwaggle host run              Run the Host in the foreground (Linux server install)`
export const HOST_RUN_HELP = `'host run' is what the Linux server install's service runs: the Host in this process, kept
running while idle until a stop or SIGTERM ends it.

`

/** What the desktop app does about a stopped Host; the standalone build has no desktop app. */
export const HOST_STOP_DESKTOP_HELP = `
If the desktop app is open it starts a new Host when it next needs one.`
export const HOST_UPDATE_STOP_DESKTOP_HELP = ` It does nothing while the desktop app is open, because the app stops its own Host when it
installs an update.`
