// A wrapper that hangs and leaves a descendant sharing its output: it starts idle.ts beside it,
// then does nothing until it is killed, so only a process-tree stop ends both.
import { spawn } from 'node:child_process'
import path from 'node:path'

const IDLE_INTERVAL_MS = 1000

spawn(process.execPath, [path.join(import.meta.dirname, 'idle.ts')], { stdio: 'inherit' })
setInterval(() => undefined, IDLE_INTERVAL_MS)
