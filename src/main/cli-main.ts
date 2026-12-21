/**
 * The standalone build's commands on Node (ADR 0095): what `openwaggle` runs on a server, where
 * no Electron is installed. It binds the Host shell and the command process to their Node
 * adapters before any command module reads a slot, then routes the invocation as the desktop
 * app's binary does (`node-command-entry.ts`). Nothing here, and nothing it loads, reaches
 * Electron, the desktop shell or the desktop UI (`cli-entry-graph.unit.test.ts`). The platform
 * services are installed first, as in every main entry (ADR 0089).
 */
import './install-node-platform-services'
import './restore-host-temporary-directory' // before any module caches a temp path
import './apply-pi-package-directory' // before any Pi module reads its package.json
import * as Effect from 'effect/Effect'
import { makeNodeCommandProcess } from './adapters/node-host/node-command-process'
import { bindNodeHostShell } from './adapters/node-host/node-host-shell'
import { isProcessAlive } from './adapters/node-host/node-process-alive'
import { homeDirectory, hostName } from './adapters/platform/platform-info'
import { bindCommandProcess } from './host-shell/command-process'
import { PlatformServicesLive } from './platform/platform-services'

/** `node cli-main.js <arguments>`: the command's own arguments follow the runtime and the script. */
const COMMAND_ARGUMENTS_START = 2
const FAILURE_EXIT_CODE = 1

async function main() {
  const argv = process.argv.slice(COMMAND_ARGUMENTS_START)
  const paths = await Effect.runPromise(
    // A command's own options are not the process's switches, which only the Host reads.
    bindNodeHostShell({ mainDirectory: __dirname, argv: [], homeDirectory: homeDirectory() }).pipe(
      Effect.provide(PlatformServicesLive),
    ),
  )
  bindCommandProcess(
    makeNodeCommandProcess({
      stateRoot: paths.userData(),
      platform: process.platform,
      hostname: hostName(),
      isProcessAlive,
      target: process,
    }),
  )
  // Loaded once the slots are bound: command modules read them as they load.
  const { startNodeCommand } = await import('./node-command-entry')
  startNodeCommand(argv)
}

main().catch((error: unknown) => {
  process.stderr.write(`error: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = FAILURE_EXIT_CODE
})
