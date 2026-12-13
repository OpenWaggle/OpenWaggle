/**
 * The native PTY probe's active-close child: `<runtime> native-pty-active-close-child <sentinel
 * path> <descendant child path>`. It starts the descendant, which writes the sentinel unless the
 * terminal's close kills it, prints its identity, answers the probe's prompt and stays alive until
 * the probe closes the terminal (native-pty-contract-probe.ts).
 */
import { spawn } from 'node:child_process'
import { IDENTITY_PREFIX, IDENTITY_SUFFIX, PROMPT_OUTPUT } from './native-pty-probe-protocol'

const FIRST_ARGUMENT_INDEX = 2
const KEEP_ALIVE_MS = 60_000

const [sentinelPath, descendantPath] = process.argv.slice(FIRST_ARGUMENT_INDEX)
if (sentinelPath === undefined || descendantPath === undefined) {
  throw new Error('Usage: native-pty-active-close-child <sentinel path> <descendant child path>')
}
const descendant = spawn(process.execPath, [descendantPath, sentinelPath], { stdio: 'ignore' })
descendant.unref()
const identity = [
  process.pid,
  descendant.pid,
  process.stdin.isTTY ? 1 : 0,
  process.stdout.isTTY ? 1 : 0,
].join(',')
process.stdout.write(`${IDENTITY_PREFIX}${identity}${IDENTITY_SUFFIX}\n`)
process.stdin.once('data', () => process.stdout.write(PROMPT_OUTPUT))
process.stdin.resume()
setInterval(() => undefined, KEEP_ALIVE_MS)
