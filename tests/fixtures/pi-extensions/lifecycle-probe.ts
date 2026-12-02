// A Pi extension that logs `start` and `shutdown` for its session's lifecycle to the `log` in the
// `.json` file beside it.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const values: unknown = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.ts$/u, '.json'), 'utf8'),
)
const logFile =
  typeof values === 'object' && values !== null ? Reflect.get(values, 'log') : undefined
if (typeof logFile !== 'string') throw new Error('lifecycle-probe needs the log file.')

export default function (pi: ExtensionAPI) {
  pi.on('session_start', () => appendFileSync(logFile, 'start\n'))
  pi.on('session_shutdown', () => appendFileSync(logFile, 'shutdown\n'))
}
