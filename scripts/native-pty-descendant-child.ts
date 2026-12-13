/**
 * The descendant the native PTY probe's active-close child starts: `<runtime>
 * native-pty-descendant-child <sentinel path>`. It writes the sentinel after a delay, so a file
 * there means the terminal's close left it alive (native-pty-contract-probe.ts).
 */
import { writeFileSync } from 'node:fs'
import { DESCENDANT_SENTINEL_DELAY_MS } from './native-pty-probe-protocol'

const FIRST_ARGUMENT_INDEX = 2

const [sentinelPath] = process.argv.slice(FIRST_ARGUMENT_INDEX)
if (sentinelPath === undefined) {
  throw new Error('Usage: native-pty-descendant-child <sentinel path>')
}
setTimeout(() => writeFileSync(sentinelPath, 'survived'), DESCENDANT_SENTINEL_DELAY_MS)
