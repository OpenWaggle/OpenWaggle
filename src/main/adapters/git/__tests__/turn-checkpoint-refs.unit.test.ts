import { turnCheckpointSessionNamespace } from '@shared/utils/turn-checkpoint-ref'
import { describe, expect, it, vi } from 'vitest'
import type * as RunGit from '../run-git'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'

const git = vi.hoisted(() => ({ runGit: vi.fn() }))
vi.mock('../run-git', async (importOriginal) => ({
  ...(await importOriginal<typeof RunGit>()),
  runGit: git.runGit,
}))

const { deleteSessionTurnCheckpointRefs } = await import('../turn-checkpoint-refs')

/** The listing fails in a project folder that is there, with Git's stderr in the C locale. */
async function listingFailsWith(stderr: string) {
  const folder = await temporaryTestDirectory('openwaggle-checkpoint-refs-listing-')
  git.runGit.mockReset()
  git.runGit.mockResolvedValueOnce({ stdout: '', stderr, code: 128 })
  return deleteSessionTurnCheckpointRefs(folder, 'sess-listing')
}

// A folder Git reaches no repository through holds no refs to delete, whichever Git says so.
describe('deleteSessionTurnCheckpointRefs when Git reaches no repository', () => {
  it.each([
    { git: '2.53', stderr: 'fatal: not a git repository: /work/gone\n' },
    {
      git: '2.56',
      stderr: 'fatal: gitfile does not point to a valid repository: /work/app/.git\n',
    },
  ])(
    'finds no refs behind a .git file naming a missing git directory (Git $git)',
    async ({ stderr }) => {
      await expect(listingFailsWith(stderr)).resolves.toEqual([])
    },
  )

  it.each([
    {
      git: '2.53',
      stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
    },
    { git: '2.56', stderr: "fatal: not a regular file: '/work/app/.git'\n" },
    { git: '2.56', stderr: "fatal: error reading '/work/app/.git'\n" },
  ])('finds no refs behind a .git that is no file or folder (Git $git)', async ({ stderr }) => {
    await expect(listingFailsWith(stderr)).resolves.toEqual([])
  })

  it.each([
    'fatal: invalid gitfile format: /work/app/.git\n',
    'fatal: no path in gitfile: /work/app/.git\n',
    'fatal: bad config line 1 in file /work/app/.git/config\n',
  ])('keeps the deletion pending on any other failure: %j', async (stderr) => {
    await expect(listingFailsWith(stderr)).rejects.toThrow(/Could not list turn checkpoint refs/u)
  })
})

// The patterns read Git's C-locale `fatal: ` prefix, so the listing must not be translated.
describe('deleteSessionTurnCheckpointRefs listing the refs', () => {
  it('runs Git in the C locale', async () => {
    const folder = await temporaryTestDirectory('openwaggle-checkpoint-refs-locale-')
    git.runGit.mockReset()
    git.runGit.mockResolvedValueOnce({ stdout: '', stderr: '', code: 0 })

    await expect(deleteSessionTurnCheckpointRefs(folder, 'sess-locale')).resolves.toEqual([])
    expect(git.runGit).toHaveBeenCalledWith(
      folder,
      [
        'for-each-ref',
        '--format=%(refname) %(objectname)',
        turnCheckpointSessionNamespace('sess-locale'),
      ],
      expect.objectContaining({ env: expect.objectContaining({ LC_ALL: 'C' }) }),
    )
  })
})
