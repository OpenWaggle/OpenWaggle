import { rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGit } from '../../../adapters/git/run-git'
import { runBoundedGitMutation } from '../git-mutation-bounds'
import { createRepositoryWithWorktree, git } from './commit.test-harness'
import {
  commit,
  HOOK_CHILD_SECONDS,
  isAlive,
  pidFile,
  readPid,
  repositoryWithHooks,
} from './git-hook-processes.test-harness'

const REAL_GIT_TEST_TIMEOUT_MS = 60_000
/** Long enough for Git to reach the hook on a loaded machine, far below the hook's own run. */
const SHORT_LIMIT_MS = 4_000
/** Far longer than Git needs to finish a checkout or a commit once what it waited for is gone. */
const SIGNAL_GAP_MS = 250

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * Holds the stop up after each SIGTERM it sends, as a machine with every core busy does when it
 * runs the process that was just signalled before the one that signals.
 */
function holdUpEachSignal() {
  const send = process.kill.bind(process)
  const hold = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    const sent = send(pid, signal)
    if (signal === 'SIGTERM') Atomics.wait(hold, 0, 0, SIGNAL_GAP_MS)
    return sent
  })
}

async function isOnDisk(file: string) {
  return stat(file).then(
    () => true,
    () => false,
  )
}

/*
 * A stop signals Git before the processes Git started (ADR 0079). Signalled after them, Git sees
 * its filter or hook end first and may take that as an answer: it writes a file unfiltered when a
 * filter that is not required dies, and commits when a hook line `slow-check || true` passes. It
 * then exited 0 before its own signal arrived, and the stopped mutation was reported as done.
 */
describe.skipIf(process.platform === 'win32')(
  'a bounded Git child stopped slowly between two signals',
  () => {
    it(
      'does not write the file whose filter was stopped',
      { timeout: REAL_GIT_TEST_TIMEOUT_MS },
      async () => {
        const { repository } = await createRepositoryWithWorktree()
        await writeFile(path.join(repository, '.gitattributes'), '*.bin filter=waits\n')
        const held = path.join(repository, 'held.bin')
        await writeFile(held, 'content\n')
        await git(repository, ['add', '--all'])
        await git(repository, ['commit', '-m', 'A filtered file'])
        // Not `required`: Git checks the file out as it is stored when this filter fails.
        await git(repository, [
          'config',
          'filter.waits.smudge',
          `echo $$ > .git/filter.pid; exec sleep ${String(HOOK_CHILD_SECONDS)}`,
        ])
        await rm(held)
        holdUpEachSignal()
        const cancel = new AbortController()

        const outcome = runGit(repository, ['checkout', '--', 'held.bin'], {
          signal: cancel.signal,
        })
        const filter = await readPid(pidFile(repository, 'filter'))
        cancel.abort()

        const result = await outcome
        expect(result.code).not.toBe(0)
        expect(result.aborted).toBe(true)
        expect(await isOnDisk(held)).toBe(false)
        expect(isAlive(filter)).toBe(false)
      },
    )

    it(
      'does not commit when the stopped hook would have passed without its child',
      { timeout: REAL_GIT_TEST_TIMEOUT_MS },
      async () => {
        const repository = await repositoryWithHooks({
          'pre-commit': `echo $$ > .git/hook.pid\nsleep ${String(HOOK_CHILD_SECONDS)} || true\n`,
        })
        holdUpEachSignal()

        const outcome = runBoundedGitMutation(SHORT_LIMIT_MS, () => commit(repository))
        const hook = await readPid(pidFile(repository, 'hook'))

        const { value, stopped } = await outcome
        expect(stopped).toBe('limit')
        expect(value.result.ok).toBe(false)
        expect((await git(repository, ['log', '-1', '--format=%s'])).trim()).toBe('Initial commit')
        expect(isAlive(hook)).toBe(false)
      },
    )
  },
)
