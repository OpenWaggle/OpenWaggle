import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GIT_SCRIPT } from '../../../test-support/script-fixtures'
import { runWithGitMutationLock, withGitMutationLock } from '../mutation-lock'
import { gitMutationLockFile } from '../mutation-lock-file'

const TEST_TIMEOUT_MS = 60_000
const LONG_ENOUGH_TO_SEE_A_WAIT_MS = 400
const ONE_SECOND_MS = 1000
const ANOTHER_START = 'Thu Jan  1 00:00:01 2026'

function git(cwd: string, args: readonly string[]) {
  const ran = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (ran.status !== 0) throw new Error(ran.stderr)
  return ran.stdout.trim()
}

/** When the system says a process started, asked as the lock asks. */
function systemStartOf(pid: number) {
  return spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { LC_ALL: 'C', TZ: 'UTC' },
  }).stdout.trim()
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

/*
 * Two OpenWaggle processes can have one repository open: each installation and profile has a
 * Session Host of its own. The lock a process keeps in memory ordered only its own mutations, so
 * a commit in one ran while a handoff in the other wrote the same index.
 */
describe('the Git mutation lock between two processes', () => {
  let root = ''
  let repository = ''
  let gitDir = ''
  let lock = ''
  const children: ChildProcess[] = []

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-mutation-lock-')))
    repository = path.join(root, 'repository')
    git(root, ['init', '--quiet', '-b', 'main', repository])
    gitDir = path.join(repository, '.git')
    lock = gitMutationLockFile(gitDir)
  })

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(root, { recursive: true, force: true })
  })

  /**
   * Starts another OpenWaggle process, as far as the lock goes: it takes the repository's lock
   * with the product's own code and holds it until it is told to give it back, or is killed.
   */
  async function anotherProcessHolding() {
    const child = spawn(process.execPath, [GIT_SCRIPT.mutationLockHolder, gitDir], {
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    children.push(child)
    const said = (word: string) =>
      new Promise<void>((resolve, reject) => {
        child.stdout.on('data', (chunk: Buffer) => {
          if (chunk.toString().includes(word)) resolve()
        })
        child.once('exit', () => reject(new Error(`The other process ended before "${word}".`)))
      })
    await said('held')
    return {
      pid: child.pid ?? 0,
      giveBack: async () => {
        const released = said('released')
        child.stdin.write('release\n')
        await released
      },
      kill: () =>
        new Promise<void>((resolve) => {
          child.once('exit', () => resolve())
          child.kill('SIGKILL')
        }),
    }
  }

  const holderIn = async () => JSON.parse(await fs.readFile(lock, 'utf8'))

  it(
    'makes a mutation wait for the one another process runs, and runs it once that has finished',
    async () => {
      const other = await anotherProcessHolding()
      const events: string[] = []
      const mutation = runWithGitMutationLock(repository, async () => {
        events.push('mutation')
        return holderIn()
      })
      await sleep(LONG_ENOUGH_TO_SEE_A_WAIT_MS)
      expect(events).toEqual([])
      await expect(holderIn()).resolves.toEqual({
        pid: other.pid,
        systemStart: systemStartOf(other.pid),
      })

      events.push('the other gave it back')
      await other.giveBack()

      // While it ran, the file named this process; afterwards the file is gone.
      await expect(mutation).resolves.toEqual({
        pid: process.pid,
        systemStart: systemStartOf(process.pid),
      })
      expect(events).toEqual(['the other gave it back', 'mutation'])
      await expect(fs.access(lock)).rejects.toThrow()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'waits the same way for an Effect, and through a linked worktree of the repository',
    async () => {
      git(repository, [
        ...['-c', 'user.name=OpenWaggle Test', '-c', 'user.email=test@openwaggle.local'],
        ...['commit', '--quiet', '--allow-empty', '-m', 'initial'],
      ])
      const worktree = path.join(root, 'linked')
      git(repository, ['worktree', 'add', '--quiet', '-b', 'linked', worktree])
      const other = await anotherProcessHolding()
      const events: string[] = []
      const mutation = Effect.runPromise(
        withGitMutationLock(
          worktree,
          Effect.sync(() => events.push('mutation')),
        ),
      )
      await sleep(LONG_ENOUGH_TO_SEE_A_WAIT_MS)
      expect(events).toEqual([])

      await other.giveBack()
      await mutation

      expect(events).toEqual(['mutation'])
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'takes over the lock of a process that was killed while it held it',
    async () => {
      const other = await anotherProcessHolding()
      await other.kill()
      await expect(holderIn()).resolves.toMatchObject({ pid: other.pid })

      await expect(runWithGitMutationLock(repository, holderIn)).resolves.toMatchObject({
        pid: process.pid,
      })

      await expect(fs.access(lock)).rejects.toThrow()
    },
    TEST_TIMEOUT_MS,
  )

  // The process that started this one is running, and is not the one that wrote the file.
  it(
    'takes over a lock whose process number another program has now',
    async () => {
      await fs.writeFile(lock, JSON.stringify({ pid: process.ppid, systemStart: ANOTHER_START }))

      await expect(runWithGitMutationLock(repository, holderIn)).resolves.toMatchObject({
        pid: process.pid,
      })
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'refuses at its limit a lock a running process holds, names the process, and leaves the file',
    async () => {
      const other = await anotherProcessHolding()
      const held = await fs.readFile(lock, 'utf8')
      let ran = false

      await expect(
        runWithGitMutationLock(
          repository,
          async () => {
            ran = true
          },
          { waitLimitMs: ONE_SECOND_MS },
        ),
      ).rejects.toThrow(
        `Another OpenWaggle process (number ${String(other.pid)}) is changing the Git repository at ${gitDir} and did not finish within 1 second. Try again when it has finished. If no other OpenWaggle is running, delete ${lock} and try again.`,
      )

      expect(ran).toBe(false)
      await expect(fs.readFile(lock, 'utf8')).resolves.toBe(held)
      // The refused mutation does not keep this process's own lock: the next one gets its turn.
      await other.giveBack()
      await expect(runWithGitMutationLock(repository, async () => 'ran')).resolves.toBe('ran')
    },
    TEST_TIMEOUT_MS,
  )

  // A process that stopped between creating the file and writing it left it empty.
  it(
    'waits for a file that is being written, and takes over one that was left empty',
    async () => {
      await fs.writeFile(lock, '')
      await expect(
        runWithGitMutationLock(repository, async () => 'ran', { waitLimitMs: ONE_SECOND_MS }),
      ).rejects.toThrow('Another OpenWaggle process (number unknown)')

      const aMinuteAgo = new Date(Date.now() - 60 * ONE_SECOND_MS)
      await fs.utimes(lock, aMinuteAgo, aMinuteAgo)

      await expect(runWithGitMutationLock(repository, async () => 'ran')).resolves.toBe('ran')
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'still runs the mutations of one process one after the other, each under the lock file',
    async () => {
      const events: string[] = []
      const mutate = (name: string) =>
        runWithGitMutationLock(repository, async () => {
          events.push(`${name} starts`)
          expect(await holderIn()).toMatchObject({ pid: process.pid })
          await sleep(LONG_ENOUGH_TO_SEE_A_WAIT_MS / 2)
          events.push(`${name} ends`)
        })

      await Promise.all([mutate('one'), mutate('other')])

      // Whichever went first ended before the other started.
      expect([
        ['one starts', 'one ends', 'other starts', 'other ends'],
        ['other starts', 'other ends', 'one starts', 'one ends'],
      ]).toContainEqual(events)
      await expect(fs.access(lock)).rejects.toThrow()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'runs a mutation of a folder that is no repository without a lock file',
    async () => {
      const folder = path.join(root, 'plain')
      await fs.mkdir(folder)

      await expect(runWithGitMutationLock(folder, async () => 'ran')).resolves.toBe('ran')

      await expect(fs.readdir(folder)).resolves.toEqual([])
    },
    TEST_TIMEOUT_MS,
  )
})
