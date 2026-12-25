import { describe, expect, it } from 'vitest'
import { branchFailure, mapBranchFailure } from '../branch-failures'

describe('branchFailure', () => {
  it('builds a failed branch mutation result', () => {
    expect(branchFailure('invalid-name', 'Branch name is invalid.')).toEqual({
      ok: false,
      code: 'invalid-name',
      message: 'Branch name is invalid.',
    })
  })
})

describe('mapBranchFailure', () => {
  it.each([
    ['fatal: not a git repository (or any of the parent directories): .git', 'not-git-repo'],
    ['fatal: a branch named feature already exists', 'branch-exists'],
    ['fatal: the requested upstream branch does not exist', 'upstream-not-found'],
    ['error: pathspec fix did not match any file(s) known to git', 'branch-not-found'],
    ['error: Your local changes would be overwritten by checkout', 'dirty-worktree'],
    ['fatal: not a valid object name: bad name', 'invalid-name'],
    ['error: cannot delete branch main checked out at repo', 'unknown'],
  ])('maps %s to %s', (stderr, code) => {
    expect(mapBranchFailure(stderr).code).toBe(code)
  })

  // Each failure as the Git version named prints it in the C locale.
  it.each([
    { git: '2.53', stderr: 'fatal: not a git repository: /work/gone\n' },
    {
      git: '2.56',
      stderr: 'fatal: gitfile does not point to a valid repository: /work/app/.git\n',
    },
    {
      git: '2.53',
      stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
    },
    { git: '2.56', stderr: "fatal: not a regular file: '/work/app/.git'\n" },
    { git: '2.56', stderr: "fatal: error reading '/work/app/.git'\n" },
  ])('says the folder is not a Git repository when Git reaches none (Git $git)', ({ stderr }) => {
    expect(mapBranchFailure(stderr)).toEqual({
      ok: false,
      code: 'not-git-repo',
      message: 'Selected folder is not a Git repository.',
    })
  })

  it.each([
    'fatal: invalid gitfile format: /work/app/.git\n',
    'fatal: no path in gitfile: /work/app/.git\n',
  ])('passes a .git file Git cannot read on as Git said it: %j', (stderr) => {
    expect(mapBranchFailure(stderr)).toEqual({ ok: false, code: 'unknown', message: stderr.trim() })
  })

  it('preserves unknown stderr and falls back when stderr is blank', () => {
    expect(mapBranchFailure('fatal: custom failure')).toEqual({
      ok: false,
      code: 'unknown',
      message: 'fatal: custom failure',
    })
    expect(mapBranchFailure('   ')).toEqual({
      ok: false,
      code: 'unknown',
      message: 'Git branch operation failed.',
    })
  })
})
