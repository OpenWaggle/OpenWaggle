import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { PR_SCRATCH_DIRECTORY } from './cli'

/**
 * No test tier: the pre-push hook runs the unit tests each push affects, and CI runs every tier
 * on the pushed commit.
 */
const GATE_SCRIPTS = ['check', 'build'] as const
/** What the gate runs, as the PR body's "### Verification" section lists it. */
export const GATE_COMMANDS = GATE_SCRIPTS.map((script) => `bun run ${script}`)
const FAILURE_TAIL_LINES = 60
const MS_PER_SECOND = 1000
const GATE_LOG = /^gate-.*\.log$/

interface GateRun {
  readonly logPath: string
  readonly seconds: number
  readonly passed: boolean
  readonly error?: Error
}

function tail(filePath: string) {
  const lines = readFileSync(filePath, 'utf8').trimEnd().split('\n')
  return lines.slice(-FAILURE_TAIL_LINES).join('\n')
}

function runLogged(script: string) {
  const logPath = path.join(PR_SCRATCH_DIRECTORY, `gate-${script}.log`)
  const log = openSync(logPath, 'w')
  const startedAt = Date.now()
  const result = spawnSync('bun', ['run', script], { stdio: ['ignore', log, log] })
  closeSync(log)
  const seconds = Math.round((Date.now() - startedAt) / MS_PER_SECOND)
  const passed = result.error === undefined && result.status === 0
  const run: GateRun = {
    logPath,
    seconds,
    passed,
    ...(result.error === undefined ? {} : { error: result.error }),
  }
  return run
}

function removeOldGateLogs() {
  mkdirSync(PR_SCRATCH_DIRECTORY, { recursive: true })
  for (const name of readdirSync(PR_SCRATCH_DIRECTORY)) {
    if (GATE_LOG.test(name)) rmSync(path.join(PR_SCRATCH_DIRECTORY, name))
  }
}

/**
 * Runs each gate script through `run`, `bun run check` then `bun run build`, and stops at the
 * first that fails. A green script prints one line; a red one prints its error or the end of its
 * log.
 */
export function runGateScripts(run: (script: string) => GateRun) {
  for (const script of GATE_SCRIPTS) {
    const result = run(script)
    if (!result.passed) {
      console.error(
        `gate: bun run ${script} failed after ${String(result.seconds)}s (log: ${result.logPath})`,
      )
      console.error(result.error?.message ?? tail(result.logPath))
      return false
    }
    console.log(`gate: bun run ${script} ok (${String(result.seconds)}s)`)
  }
  return true
}

/** The `pr:ready` gate, each script logged to `.tmp/pr/gate-<script>.log`. */
export function runReadyGate() {
  removeOldGateLogs()
  return runGateScripts(runLogged)
}
