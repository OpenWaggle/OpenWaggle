// `process-tree.ts <readiness path> <exit|stay>`: starts idle.ts beside it as a descendant, writes
// `{ descendantPid, processGroupId }` to the readiness path, then exits or stays alive.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const IDLE_INTERVAL_MS = 1000

const [readinessPath, after] = process.argv.slice(2)
if (readinessPath === undefined || (after !== 'exit' && after !== 'stay')) {
  throw new Error('Usage: process-tree.ts <readiness path> <exit|stay>')
}
const descendant = spawn(process.execPath, [path.join(import.meta.dirname, 'idle.ts')], {
  stdio: 'ignore',
})
if (descendant.pid === undefined) throw new Error('Descendant PID unavailable')
fs.writeFileSync(
  readinessPath,
  JSON.stringify({ descendantPid: descendant.pid, processGroupId: process.pid }),
)
if (after === 'exit') process.exit(0)
setInterval(() => undefined, IDLE_INTERVAL_MS)
