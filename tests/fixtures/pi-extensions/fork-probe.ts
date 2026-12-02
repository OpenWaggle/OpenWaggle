// A Pi extension that logs each fork's source session file and each session start (its reason,
// previous file, file and id) to the `log` in the `.json` file beside it.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const values: unknown = JSON.parse(
  readFileSync(fileURLToPath(import.meta.url).replace(/\.ts$/u, '.json'), 'utf8'),
)
const logFile =
  typeof values === 'object' && values !== null ? Reflect.get(values, 'log') : undefined
if (typeof logFile !== 'string') throw new Error('fork-probe needs the log file.')

const log = (line: string) => appendFileSync(logFile, `${line}\n`)

export default function (pi: ExtensionAPI) {
  pi.on('session_before_fork', (_event, ctx) =>
    log(`before ${ctx.sessionManager.getSessionFile()}`),
  )
  pi.on('session_start', (event, ctx) =>
    log(
      [
        'start',
        event.reason,
        event.previousSessionFile,
        ctx.sessionManager.getSessionFile(),
        ctx.sessionManager.getSessionId(),
      ].join(' '),
    ),
  )
}
