import { type ChildProcess, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_STACKED_ACTION_WAIT_LIMIT_MS, installGitDrainProbe } from '../git-mutation-bounds'
import { refusedGitMutation, runWithGitMutationLock, withGitMutationLock } from '../mutation-lock'
import { gitMutationLockFile } from '../mutation-lock-file'
import { startProcessHolding } from './mutation-lock-other-process.test-support'

const TEST_TIMEOUT_MS = 60_000
const WAITING_MS = 300
/** The longest wait there is: a stacked action's twenty minutes. */
const LOCK_WAIT = { waitLimitMs: GIT_STACKED_ACTION_WAIT_LIMIT_MS }

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

/*
 * A Session Host that is asked to stop, for an upgrade, stops once its mutations have ended. One
 * that waited for another OpenWaggle process's lock waited on for its whole limit, fifteen or
 * twenty minutes, and held the Host for it without having started any Git.
 */
describe('a wait for another process’s Git mutation lock while the Session Host stops', () => {
  let root = ''
  let repository = ''
  let lock = ''
  let isStopping = false
  const children: ChildProcess[] = []

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-lock-stop-')))
    repository = path.join(root, 'repository')
    spawnSync('git', ['init', '--quiet', '-b', 'main', repository])
    lock = gitMutationLockFile(path.join(repository, '.git'))
    isStopping = false
    installGitDrainProbe(() => isStopping)
  })

  afterEach(async () => {
    installGitDrainProbe(() => false)
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(root, { recursive: true, force: true })
  })

  async function anotherProcessHolding() {
    const other = await startProcessHolding(path.join(repository, '.git'))
    children.push(other.child)
    return other
  }

  const sentence = (pid: number) =>
    `The Session Host was stopping, so this did not go on waiting for another OpenWaggle process (number ${String(pid)}) that is changing the Git repository at ${path.join(repository, '.git')}. Nothing was changed. Try again.`

  it(
    'ends the wait with a refusal that says so, and leaves the other process its lock',
    async () => {
      const other = await anotherProcessHolding()
      const ran: string[] = []
      const mutation = runWithGitMutationLock(
        repository,
        async () => {
          ran.push('mutation')
        },
        LOCK_WAIT,
      ).then(
        () => 'ran',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      )
      await sleep(WAITING_MS)
      expect(ran).toEqual([])

      isStopping = true

      await expect(mutation).resolves.toBe(sentence(other.pid))
      expect(ran).toEqual([])
      expect(JSON.parse(await fs.readFile(lock, 'utf8'))).toMatchObject({ pid: other.pid })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'answers an Effect-based mutation’s own refusal with that sentence',
    async () => {
      const other = await anotherProcessHolding()
      isStopping = true

      const answered = await Effect.runPromise(
        withGitMutationLock(repository, Effect.succeed({ ok: true as const }), {
          ...LOCK_WAIT,
          refused: refusedGitMutation,
        }),
      )

      expect(answered).toEqual({ ok: false, code: 'unknown', message: sentence(other.pid) })
    },
    TEST_TIMEOUT_MS,
  )

  // Its Git children are stopped by their own bound once the Host stops; the lock does not wait.
  it(
    'still runs a mutation whose lock is free',
    async () => {
      isStopping = true

      await expect(runWithGitMutationLock(repository, async () => 'ran', LOCK_WAIT)).resolves.toBe(
        'ran',
      )
    },
    TEST_TIMEOUT_MS,
  )
})
