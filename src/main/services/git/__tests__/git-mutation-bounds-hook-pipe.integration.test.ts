import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runBoundedGitMutation } from '../git-mutation-bounds'
import { git } from './commit.test-harness'
import {
  backgroundSleep,
  commit,
  isAlive,
  pidFile,
  readPid,
  repositoryWithHooks,
  waitingHook,
} from './git-hook-processes.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Long enough for Git to reach its hooks on a loaded machine, far below the hooks' sleeps. */
const SHORT_LIMIT_MS = 4_000
/** What a stop may take past its limit: `ps`, SIGTERM, and SIGKILL 2 s later at worst. */
const STOP_RETURN_BOUND_MS = 8_000

let pathDirectory: string | null = null

afterEach(async () => {
  if (pathDirectory === null) return
  vi.unstubAllEnvs()
  await rm(pathDirectory, { recursive: true, force: true })
  pathDirectory = null
})

/** A PATH with Git and `sleep` on it, and no `ps`, for the rest of the case. */
async function pathWithoutPs() {
  pathDirectory = await mkdtemp(path.join(tmpdir(), 'openwaggle-no-ps-'))
  for (const tool of ['git', 'sleep']) {
    const resolved = execFileSync('/usr/bin/which', [tool], { encoding: 'utf8' }).trim()
    await symlink(resolved, path.join(pathDirectory, tool))
  }
  vi.stubEnv('PATH', pathDirectory)
}

async function timed<T>(operation: () => Promise<T>) {
  const startedAt = Date.now()
  const value = await operation()
  return { value, elapsedMs: Date.now() - startedAt }
}

/*
 * A process that still holds Git's output pipe must not hold the call: the limit, a stopping Host
 * or a cancel answers within a few seconds, and a Git that already exited answers its own result
 * about a second after it exits. A process a hook put in the background and left is not Git's any
 * more; it keeps running, as the docs say.
 */
describe.skipIf(process.platform === 'win32')('a bounded Git child whose output stays held', () => {
  it(
    'answers at the limit when a hook backgrounded a sleep and exited while Git still runs',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHooks({
        'pre-commit': `${backgroundSleep('orphan')}exit 0\n`,
        'commit-msg': waitingHook(),
      })
      const outcome = timed(() => runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository)))
      const orphan = await readPid(pidFile(repository, 'orphan'))
      const hook = await readPid(pidFile(repository, 'hook'))

      const { value, elapsedMs } = await outcome
      expect(value.stopped).toBe('limit')
      expect(value.value.result.ok).toBe(false)
      expect(elapsedMs).toBeLessThan(SHORT_LIMIT_MS + STOP_RETURN_BOUND_MS)
      expect(isAlive(hook)).toBe(false)
      expect(isAlive(orphan)).toBe(true)
    },
  )

  it(
    "answers Git's own success soon after Git exits while a process its hook left holds the output",
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHooks({
        'pre-commit': `${backgroundSleep('orphan')}exit 0\n`,
      })
      const outcome = timed(() => runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository)))
      const orphan = await readPid(pidFile(repository, 'orphan'))

      const { value, elapsedMs } = await outcome
      expect(value.stopped).toBeNull()
      expect(value.value.result.ok).toBe(true)
      expect(elapsedMs).toBeLessThan(SHORT_LIMIT_MS)
      expect((await git(repository, ['log', '-1', '--format=%s'])).trim()).toBe('Hooked commit')
      expect(isAlive(orphan)).toBe(true)
    },
  )

  it(
    'answers at the limit when ps is not on PATH, signalling Git alone',
    { timeout: REAL_GIT_TEST_TIMEOUT_MS },
    async () => {
      const repository = await repositoryWithHooks({ 'pre-commit': waitingHook() })
      await pathWithoutPs()
      const outcome = timed(() => runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository)))
      const hook = await readPid(pidFile(repository, 'hook'))
      const hookChild = await readPid(pidFile(repository, 'hook-child'))

      const { value, elapsedMs } = await outcome
      expect(value.stopped).toBe('limit')
      expect(value.value.result.ok).toBe(false)
      expect(elapsedMs).toBeLessThan(SHORT_LIMIT_MS + STOP_RETURN_BOUND_MS)
      // Without the process table the tree is unknown; Git does not pass the signal to its hook.
      expect(isAlive(hook)).toBe(true)
      expect(isAlive(hookChild)).toBe(true)
    },
  )
})
