import { type BashSpawnContext, getShellConfig } from '@earendil-works/pi-coding-agent'

/** The variable that carries the agent's command to Git Bash on Windows. */
export const BASH_COMMAND_ENV = 'OPENWAGGLE_BASH_COMMAND'

/**
 * What Git Bash runs instead: the command, read from the variable. `export -n` keeps the variable
 * out of the environment of the programs the command starts, and `?` fails the command instead of
 * running nothing when a bash that does not see Windows variables gets it.
 */
export const BASH_COMMAND_FROM_ENV = `export -n ${BASH_COMMAND_ENV}; eval "\${${BASH_COMMAND_ENV}?}"`

/**
 * How Pi hands the command to the bash it found: as `bash -c <command>`, on stdin, or (Pi 1.10,
 * Git Bash) in its own variable.
 */
type BashCommandTransport = () => 'argv' | 'stdin' | 'env'

function piBashCommandTransport() {
  return getShellConfig().commandTransport ?? 'argv'
}

/**
 * Pi runs Git Bash as `bash -c <command>`. Windows passes a program one command line, and the MSYS
 * runtime Git Bash is built on reads every `\\` inside a quoted argument as `\`, so the command the
 * agent wrote is not the one that runs: regular expressions, `sed` patterns, JSON escapes and
 * heredocs lose half their backslashes, inside single quotes too (#583). The command reaches Bash
 * through an environment variable instead, which nothing re-parses, and `eval` runs it as `-c`
 * does, except that a syntax error exits 1 instead of 2 and its message names `eval` instead of
 * `-c`.
 *
 * Only on Windows, and only for a bash Pi gives its command through argv: the legacy WSL launcher
 * reads it from stdin already, and a Windows variable does not reach WSL.
 */
export function createWindowsBashCommandHook(
  platform: NodeJS.Platform,
  commandTransport: BashCommandTransport = piBashCommandTransport,
) {
  let transport: ReturnType<BashCommandTransport> | undefined
  return (context: BashSpawnContext) => {
    if (platform !== 'win32') return context
    try {
      // Pi resolves the shell again for every command; it is resolved here once per Run.
      transport ??= commandTransport()
    } catch {
      // No bash at all: Pi's own spawn reports that.
      return context
    }
    if (transport !== 'argv') return context
    return {
      ...context,
      command: BASH_COMMAND_FROM_ENV,
      env: { ...context.env, [BASH_COMMAND_ENV]: context.command },
    }
  }
}
