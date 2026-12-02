// A stand-in for `npx` that hangs: it starts a child (as npx starts `node`, or an install) that
// outlives it unless its tree is stopped, writes that child's pid to its first argument, and
// never answers.
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

const KEEP_ALIVE_MS = 1000

const stayAlive = path.join(import.meta.dirname, '..', 'child-process', 'stay-alive.mts')
const child = spawn(process.execPath, [stayAlive], { stdio: 'ignore' })
writeFileSync(process.argv[2] ?? '', String(child.pid))
setInterval(() => undefined, KEEP_ALIVE_MS)
