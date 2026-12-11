import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitMutationLockFile } from '../../services/git/mutation-lock-file'
import { startProcessHolding } from '../../services/git/__tests__/mutation-lock-other-process.test-support'
import {
  applyWorkspaceHandoffSeed,
  captureWorkspaceHandoffSeed,
} from '../git/workspace-handoff-snapshot'
import {
  createHandoffRepository,
  git,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'

const waits = vi.hoisted(() => ({ handoffMs: 20_000 }))

// A local mutation's wait is a second here, and a handoff's is the test's to say.
vi.mock('../../services/git/git-mutation-bounds', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/git/git-mutation-bounds')>()
  const ONE_SECOND_MS = 1000
  return {
    ...real,
    GIT_LOCAL_MUTATION_WAIT_LIMIT_MS: ONE_SECOND_MS,
    get GIT_HANDOFF_WAIT_LIMIT_MS() {
      return waits.handoffMs
    },
  }
})

const TWENTY_SECONDS_MS = 20_000
const TWO_SECONDS_MS = 2000
/** Longer than a local mutation waits here, so one would have been refused by now. */
const PAST_THE_LOCAL_LIMIT_MS = 2500

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

/*
 * Another OpenWaggle process changes the repository while a handoff is applied here: a commit in
 * a second Session Host, which may run a hook for fifteen minutes. A handoff waited five for it.
 * It now waits as long as that commit may take, and past that it is refused before it writes.
 */
describe('a Workspace handoff while another OpenWaggle process changes the repository', () => {
  let temporaryRoot = ''
  let repository = ''
  let target = ''
  let gitDir = ''
  const children: ChildProcess[] = []
  const edited = () => fs.readFile(path.join(target, 'src', 'e.txt'), 'utf8')

  beforeEach(async () => {
    const created = await createHandoffRepository()
    temporaryRoot = await fs.realpath(created.temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(created.repository))
    gitDir = path.join(repository, '.git')
    target = path.join(temporaryRoot, 'existing')
    await git(repository, ['worktree', 'add', '-b', 'existing', target, 'HEAD'])
    await fs.writeFile(path.join(repository, 'src', 'e.txt'), 'two\n')
    waits.handoffMs = TWENTY_SECONDS_MS
  })

  afterEach(async () => {
    for (const child of children.splice(0)) child.kill('SIGKILL')
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  async function applyWhileAnotherProcessHolds() {
    const seed = await captureWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: repository,
      workspaceId: 'other-process',
    })
    const other = await startProcessHolding(gitDir)
    children.push(other.child)
    const applied = applyWorkspaceHandoffSeed({
      projectPath: repository,
      workingPath: target,
      ...seed,
    })
    return { other, applied }
  }

  it(
    'waits longer than a local mutation does, and writes once the other process has ended',
    async () => {
      const { other, applied } = await applyWhileAnotherProcessHolds()

      const sooner = await Promise.race([
        applied.then(() => 'applied'),
        sleep(PAST_THE_LOCAL_LIMIT_MS).then(() => 'still waiting'),
      ])
      const meanwhile = await edited()
      await other.giveBack()
      await applied

      expect([sooner, meanwhile]).toEqual(['still waiting', 'one\n'])
      expect(await edited()).toBe('two\n')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'is refused with the sentence that names the other process past its wait, and writes nothing',
    async () => {
      waits.handoffMs = TWO_SECONDS_MS
      const { other, applied } = await applyWhileAnotherProcessHolds()

      await expect(applied).rejects.toThrow(
        `Another OpenWaggle process (number ${String(other.pid)}) is changing the Git repository at ${gitDir} and did not finish within 2 seconds. Try again when it has finished. If no other OpenWaggle is running, delete ${gitMutationLockFile(gitDir)} and try again.`,
      )

      expect(await edited()).toBe('one\n')
      // Nothing was begun: no record of an apply is in the checkout.
      expect(await git(target, ['for-each-ref', '--format=%(refname)', 'refs/worktree'])).toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
