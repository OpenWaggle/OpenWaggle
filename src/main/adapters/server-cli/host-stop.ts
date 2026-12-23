import { stopHostForUpdate } from '../../host-cli'
import { parseMcpCliArguments } from '../../mcp-cli-arguments'

/**
 * Stops the Session Host the way an update does (`openwaggle host stop --update`, with
 * `--if-idle` when nobody can answer its question about active agent runs) and returns the
 * state it reports.
 */
export async function stopHostForUpdateState(options: { readonly ifIdle: boolean }) {
  const args = options.ifIdle ? ['--update', '--if-idle'] : ['--update']
  const report = await stopHostForUpdate(parseMcpCliArguments(args))
  return report.state
}

/** Whether a stop state means no Session Host runs any more. */
export function hostStopped(state: string) {
  return state === 'stopped' || state === 'not-running' || state === 'not-installed'
}
