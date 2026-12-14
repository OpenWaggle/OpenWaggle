import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { withoutPersonHooks } from '../git/git-child-hooks'
import { runGit } from '../git/run-git'
import { streamGit, streamGitOutput } from '../git/stream-git'
import {
  createHandoffRepository,
  REAL_GIT_TEST_TIMEOUT_MS,
} from './workspace-handoff-git.test-support'
import {
  hookRuns,
  NO_HOOKS_FOLDER,
  noHooksFoldersUnder,
  REF_HOOK,
  WAYS,
} from './workspace-handoff-person-hooks.test-support'

const A_MINUTE_MS = 60_000
const WRITE_A_REF = ['update-ref', 'refs/heads/written', 'HEAD']

/** The three ways the app starts Git. Each writes a ref, which runs `reference-transaction`. */
const STARTERS: readonly {
  readonly by: string
  readonly write: (cwd: string) => Promise<unknown>
}[] = [
  { by: 'runGit', write: (cwd) => runGit(cwd, WRITE_A_REF) },
  { by: 'streamGit', write: (cwd) => streamGit(cwd, WRITE_A_REF, () => undefined) },
  {
    by: 'streamGitOutput',
    write: (cwd) => streamGitOutput(cwd, WRITE_A_REF, () => undefined, A_MINUTE_MS),
  },
]

/*
 * `withoutPersonHooks` is how a handoff keeps the person's hooks out of its own work in a
 * submodule. It reaches the Git children started inside it and no other, whichever way the app
 * starts them, and it leaves nothing behind.
 */
describe('Git children started without the hooks of the person', () => {
  let temporaryRoot = ''
  let repository = ''
  let gitDir = ''
  let log = ''

  beforeEach(async () => {
    const created = await createHandoffRepository()
    temporaryRoot = await fs.realpath(created.temporaryRoot)
    repository = path.join(temporaryRoot, path.basename(created.repository))
    gitDir = path.join(repository, '.git')
    log = path.join(temporaryRoot, 'ran')
    await WAYS[0].install(repository, log)
  })

  afterEach(async () => {
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it.each(STARTERS)(
    'runs no hook for a child $by starts inside, and runs it for one started after',
    async ({ write }) => {
      await withoutPersonHooks(gitDir, () => write(repository))
      const inside = await hookRuns(log)
      await runGit(repository, ['update-ref', '-d', 'refs/heads/written'])
      await hookRuns(log)

      await write(repository)

      expect(inside).toEqual([])
      expect(await hookRuns(log)).toEqual([`${REF_HOOK} ${repository}`])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'leaves a child started elsewhere meanwhile its hooks',
    async () => {
      let finish: () => void = () => undefined
      const held = new Promise<void>((resolve) => {
        finish = resolve
      })
      let entered: () => void = () => undefined
      const inside = new Promise<void>((resolve) => {
        entered = resolve
      })
      const work = withoutPersonHooks(gitDir, async () => {
        entered()
        await held
      })
      await inside

      await runGit(repository, WRITE_A_REF)
      finish()
      await work

      expect(await hookRuns(log)).toEqual([`${REF_HOOK} ${repository}`])
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'points Git at one empty folder of its own while the work runs, and removes it afterwards',
    async () => {
      const folders = () => fs.readdir(path.join(gitDir, NO_HOOKS_FOLDER), { recursive: true })

      const during = await withoutPersonHooks(gitDir, async () => {
        const outer = await folders()
        // Work inside work is the same piece of work.
        return [outer, await withoutPersonHooks(gitDir, folders)]
      })

      expect(during[0]).toHaveLength(1)
      expect(during[1]).toEqual(during[0])
      expect(await noHooksFoldersUnder(temporaryRoot)).toEqual([])
      // Nothing was written to the repository's settings either.
      const hooksPath = await runGit(repository, ['config', '--get-regexp', 'hookspath'])
      expect(hooksPath.stdout).toBe('')
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )

  it(
    'makes nothing where no Git directory is, and the child still runs no hook',
    async () => {
      const gone = path.join(temporaryRoot, 'modules', 'gone')

      await withoutPersonHooks(gone, () => runGit(repository, WRITE_A_REF))

      expect(await hookRuns(log)).toEqual([])
      await expect(fs.access(path.dirname(gone))).rejects.toThrow()
      const written = await runGit(repository, ['rev-parse', '--verify', 'refs/heads/written'])
      expect(written.code).toBe(0)
    },
    REAL_GIT_TEST_TIMEOUT_MS,
  )
})
