import * as NodeServices from '@effect/platform-node/NodeServices'
import { Effect, Layer } from 'effect'
import { HostBrowserDirectoryLive } from './adapters/host-browser/host-browser-directory-live'
import { runHostBrowserSetup } from './adapters/host-browser/host-browser-setup'
import { makeHostBrowserSetupSystem } from './adapters/host-browser/host-browser-setup-system'
import { CLI_EXIT } from './cli-error'
import { writeCliStdout } from './cli-stdout'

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

const BrowserCliLive = Layer.mergeAll(
  NodeServices.layer,
  HostBrowserDirectoryLive.pipe(Layer.provide(NodeServices.layer)),
)

function writeError(text: string) {
  process.stderr.write(text)
}

/** `openwaggle browser`: prepares this host for the Session Host's headless browser (ADR 0085). */
export async function runBrowserCli(args: readonly string[]) {
  const [command, ...options] = args
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    await writeCliStdout(`${usage()}\n`)
    return CLI_EXIT.SUCCESS
  }
  const unknownOption = options.find((option) => option !== '--dry-run')
  if (command !== 'setup' || unknownOption !== undefined) {
    const problem =
      command === 'setup'
        ? `unknown option '${unknownOption ?? ''}'`
        : `unknown browser command '${command}'`
    writeError(`openwaggle browser: ${problem}.\n\n${usage()}\n`)
    return CLI_EXIT.USAGE
  }
  const program = Effect.gen(function* () {
    const system = yield* makeHostBrowserSetupSystem(writeCliStdout)
    yield* runHostBrowserSetup(system, { dryRun: options.includes('--dry-run') })
  })
  return Effect.runPromise(
    program.pipe(
      Effect.scoped,
      Effect.as(CLI_EXIT.SUCCESS),
      Effect.catch((error: Error) =>
        Effect.sync(() => writeError(`openwaggle browser setup: ${error.message}\n`)).pipe(
          Effect.as(CLI_EXIT.FAILURE),
        ),
      ),
      Effect.provide(BrowserCliLive),
    ),
  )
}
