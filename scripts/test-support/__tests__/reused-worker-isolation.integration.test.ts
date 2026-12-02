import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { nodeRuntime } from '../../support/node-runtime'
import { REUSED_WORKER_SETUP } from '../vitest-tier-options'

const run = promisify(execFile)
const VITEST = path.resolve('node_modules/vitest/vitest.mjs')
const RUN_TIMEOUT_MS = 120_000

/**
 * Fixtures copied into a scratch directory and run there with the config beside them
 * (tests/fixtures/reused-worker). `node`: two files for one reused worker; the larger runs first
 * and dirties it, the other checks. `jsdom`: the first removes a focused element under fake timers
 * and again under real ones with a frame callback pending: each makes jsdom 31 schedule its focus
 * fixup on the interval that also runs frame callbacks, and the reset then clears the timers that
 * are left. The second needs a frame callback to fire (`patches/jsdom@31.0.1.patch`).
 */
const FIXTURES_ROOT = path.resolve('tests/fixtures/reused-worker')

let directory = ''

afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = ''
})

async function runFixtures(
  setupFiles: readonly string[],
  runtime: 'bun' | 'node' = 'bun',
  environment: 'node' | 'jsdom' = 'node',
) {
  directory = await mkdtemp(path.join(os.tmpdir(), 'reused-worker-'))
  await cp(path.join(FIXTURES_ROOT, environment), directory, { recursive: true })
  await cp(path.join(FIXTURES_ROOT, 'vitest.config.ts'), path.join(directory, 'vitest.config.ts'))
  const pidLog = path.join(directory, 'pids')
  const executable = runtime === 'node' ? nodeRuntime().execPath : process.execPath
  const args = [...(runtime === 'bun' ? ['--bun'] : []), VITEST, 'run', '--root', directory]
  const result = await run(executable, args, {
    cwd: directory,
    env: {
      ...fixtureEnv(),
      PID_LOG: pidLog,
      REUSED_WORKER_SETUP_FILES: JSON.stringify(setupFiles),
      REUSED_WORKER_ENVIRONMENT: environment,
      REUSED_WORKER_REPOSITORY_ROOT: path.resolve('.'),
      VITE_CONFIG_NATIVE_IGNORE_WARNING: 'true',
    },
    timeout: RUN_TIMEOUT_MS,
  }).then(
    (output) => ({ passed: true, output: output.stdout + output.stderr }),
    (error: unknown) => ({ passed: false, output: failedOutput(error) }),
  )
  const pids = new Set((await readFile(pidLog, 'utf8')).split('\n').filter(Boolean))
  return { ...result, workers: pids.size }
}

/** The parent's env without VITEST_MAX_WORKERS, which overrides the fixture config's one worker. */
function fixtureEnv() {
  const { VITEST_MAX_WORKERS: _ignored, ...env } = process.env
  return env
}

function failedOutput(error: unknown) {
  const stream = (key: 'stdout' | 'stderr') => {
    const value: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, key) : ''
    return typeof value === 'string' ? value : ''
  }
  return stream('stdout') + stream('stderr')
}

describe('the reused-worker reset', () => {
  it(
    'gives a second file in one worker the modules, mocks and process state of a fresh one',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const result = await runFixtures([path.resolve(REUSED_WORKER_SETUP)])

      expect(result.output).toContain('2 passed')
      expect(result).toMatchObject({ passed: true, workers: 1 })
    },
  )

  // Proves the fixtures detect a leak: without the reset the second file sees the first's state.
  it(
    'lets the first file leak into the second without it',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const result = await runFixtures([])

      expect(result).toMatchObject({ passed: false, workers: 1 })
      expect(result.output).toContain('starts from what a fresh worker gives')
    },
  )

  // `syncBuiltinESMExports()` is a no-op on Bun, so only Node sees a leaked ESM named export.
  it(
    'puts back the ESM named export a builtin patch published on Node',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const result = await runFixtures([path.resolve(REUSED_WORKER_SETUP)], 'node')

      expect(result.output).toContain('2 passed')
      expect(result).toMatchObject({ passed: true, workers: 1 })
    },
  )

  it(
    'keeps jsdom frame callbacks running and empties the root element after a file dirtied both',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const result = await runFixtures([path.resolve(REUSED_WORKER_SETUP)], 'bun', 'jsdom')

      expect(result.output).toContain('4 passed')
      expect(result).toMatchObject({ passed: true, workers: 1 })
    },
  )
})
