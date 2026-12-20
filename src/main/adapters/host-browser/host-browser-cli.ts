import * as Effect from 'effect/Effect'
import { CLI_EXIT } from '../../cli-error'
import { runHostBrowserSetup } from './host-browser-setup'
import { makeHostBrowserSetupSystem } from './host-browser-setup-system'

function usage() {
  return `OpenWaggle browser

Usage:
  openwaggle browser setup [--dry-run]

The Session Host runs the agent's browser tools in a headless browser when no
desktop app is connected, and downloads that browser on first use. On Linux,
setup loads the AppArmor profile Chrome's sandbox needs on Ubuntu 23.10 and
later, and installs the libraries and fonts the browser loads. Run it as your
regular user; the steps that need root run through sudo. --dry-run only
reports what setup would do.`
}

/** Where `openwaggle browser` reads and writes: the Host browser folder and the CLI's output. */
export interface HostBrowserCliIo {
  readonly root: string
  readonly write: (text: string) => Promise<void>
  readonly writeError: (text: string) => void
}

/**
 * `openwaggle browser`: prepares this host for the Session Host's headless browser (ADR 0093).
 * Resolves to the exit status.
 */
export function runBrowserCli(args: readonly string[], io: HostBrowserCliIo) {
  const [command, ...options] = args
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    return Effect.promise(() => io.write(`${usage()}\n`)).pipe(Effect.as(CLI_EXIT.SUCCESS))
  }
  const unknownOption = options.find((option) => option !== '--dry-run')
  if (command !== 'setup' || unknownOption !== undefined) {
    const problem =
      command === 'setup'
        ? `unknown option '${unknownOption ?? ''}'`
        : `unknown browser command '${command}'`
    return Effect.sync(() => io.writeError(`openwaggle browser: ${problem}.\n\n${usage()}\n`)).pipe(
      Effect.as(CLI_EXIT.USAGE),
    )
  }
  return Effect.gen(function* () {
    const system = yield* makeHostBrowserSetupSystem(io.root, io.write)
    yield* runHostBrowserSetup(system, { dryRun: options.includes('--dry-run') })
  }).pipe(
    Effect.scoped,
    Effect.as(CLI_EXIT.SUCCESS),
    Effect.catch((error: Error) =>
      Effect.sync(() => io.writeError(`openwaggle browser setup: ${error.message}\n`)).pipe(
        Effect.as(CLI_EXIT.FAILURE),
      ),
    ),
  )
}
