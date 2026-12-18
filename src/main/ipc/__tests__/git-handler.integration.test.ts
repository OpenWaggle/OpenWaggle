import { match } from '@diegogbrisa/ts-match'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  execFileMock,
  loadGitHandlers,
  registeredHandler,
  resetGitHandlerMocks,
  STATUS_WORK_TREE_AND_BRANCH,
} from './git-handler.test-harness'

describe('registerGitHandlers status', () => {
  let registerGitHandlers: Awaited<ReturnType<typeof loadGitHandlers>>['registerGitHandlers']
  let invalidateGitStatusCache: Awaited<
    ReturnType<typeof loadGitHandlers>
  >['invalidateGitStatusCache']

  beforeEach(async () => {
    resetGitHandlerMocks()
    ;({ invalidateGitStatusCache, registerGitHandlers } = await loadGitHandlers())
    invalidateGitStatusCache()
  })

  it('returns parsed git status summary with correct ahead/behind', async () => {
    execFileMock.mockImplementation(
      (
        _cmd: string,
        args: string[],
        _opts: unknown,
        cb: (err: Error | null, stdout: string, stderr: string) => void,
      ) => {
        const key = args.join(' ')
        match(key)
          .with('rev-parse --is-inside-work-tree', () => cb(null, 'true\n', ''))
          .with(STATUS_WORK_TREE_AND_BRANCH, () => cb(null, 'true\nmain\n', ''))
          .with('-c core.quotePath=false status --porcelain=v1 -z', () =>
            cb(null, ' M src/main/index.ts\n?? docs/new.md\n', ''),
          )
          .with(
            '-c core.quotePath=false diff --no-relative --raw --abbrev=7 --numstat -z HEAD --',
            () => cb(null, '10\t2\tsrc/main/index.ts\n', ''),
          )
          .with(
            '-c core.quotePath=false diff --no-relative --cached --raw --abbrev=7 --numstat -z',
            () => cb(null, '', ''),
          )
          .with('-c core.quotePath=false diff --no-relative --raw --abbrev=7 --numstat -z', () =>
            cb(null, '10\t2\tsrc/main/index.ts\n', ''),
          )
          .with('rev-list --left-right --count HEAD...@{upstream} --', () => cb(null, '3\t1\n', ''))
          .otherwise(() => cb(new Error(`Unexpected git command: ${key}`), '', ''))
      },
    )

    registerGitHandlers()
    const handler = registeredHandler('git:status')
    expect(handler).toBeDefined()

    const result = await handler?.({}, '/tmp/repo')

    expect(result).toMatchObject({
      branch: 'main',
      additions: 10,
      deletions: 2,
      filesChanged: 2,
      stagedChanges: { filesChanged: 0, additions: 0, deletions: 0 },
      unstagedChanges: { filesChanged: 2, additions: 10, deletions: 2 },
      ahead: 3,
      behind: 1,
    })
  })

  it('normalizes renamed paths from porcelain and numstat into a single changed file', async () => {
    execFileMock.mockImplementation(
      (
        _cmd: string,
        args: string[],
        _opts: unknown,
        cb: (err: Error | null, stdout: string, stderr: string) => void,
      ) => {
        const key = args.join(' ')
        match(key)
          .with('rev-parse --is-inside-work-tree', () => cb(null, 'true\n', ''))
          .with(STATUS_WORK_TREE_AND_BRANCH, () => cb(null, 'true\nmain\n', ''))
          .with('-c core.quotePath=false status --porcelain=v1 -z', () =>
            // `RM` is what git emits for a rename that was then modified; `MM` never carries a rename.
            cb(null, 'RM old.txt -> new.txt\n', ''),
          )
          .with(
            '-c core.quotePath=false diff --no-relative --raw --abbrev=7 --numstat -z HEAD --',
            () => cb(null, '1\t0\told.txt => new.txt\n', ''),
          )
          .with(
            '-c core.quotePath=false diff --no-relative --cached --raw --abbrev=7 --numstat -z',
            () => cb(null, '1\t0\told.txt => new.txt\n', ''),
          )
          .with('-c core.quotePath=false diff --no-relative --raw --abbrev=7 --numstat -z', () =>
            cb(null, '', ''),
          )
          .with('rev-list --left-right --count HEAD...@{upstream} --', () => cb(null, '0\t0\n', ''))
          .otherwise(() => cb(new Error(`Unexpected git command: ${key}`), '', ''))
      },
    )

    registerGitHandlers()
    const handler = registeredHandler('git:status')
    expect(handler).toBeDefined()

    const result = await handler?.({}, '/tmp/repo')

    expect(result).toMatchObject({
      filesChanged: 1,
      additions: 1,
      deletions: 0,
      stagedChanges: { filesChanged: 1, additions: 1, deletions: 0 },
      unstagedChanges: { filesChanged: 1, additions: 0, deletions: 0 },
      changedFiles: [
        {
          path: 'new.txt',
          additions: 1,
          deletions: 0,
          status: 'modified',
          staged: true,
          unstaged: true,
        },
      ],
    })
  })
})
