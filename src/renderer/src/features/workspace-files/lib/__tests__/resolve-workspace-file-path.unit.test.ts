import type { WorkspaceFileEntry } from '@shared/types/workspace-files'
import { describe, expect, it } from 'vitest'
import {
  isMissingWorkspaceFileError,
  matchWorkspaceFileCandidates,
  workspaceFileResolutionQuery,
} from '../resolve-workspace-file-path'

const ENTRIES: readonly WorkspaceFileEntry[] = [
  {
    path: 'src/main/application/change-request-snapshot-follower.ts',
    basename: 'change-request-snapshot-follower.ts',
  },
  {
    path: 'src/main/application/__tests__/change-request-snapshot-follower.unit.test.ts',
    basename: 'change-request-snapshot-follower.unit.test.ts',
  },
  { path: '.agents/skills/pr/SKILL.md', basename: 'SKILL.md' },
  { path: '.agents/skills/ready/SKILL.md', basename: 'SKILL.md' },
  { path: 'docs/pr/SKILL.md', basename: 'SKILL.md' },
  { path: 'src/shared/utils/README.md', basename: 'README.md' },
]

describe('resolve-workspace-file-path', () => {
  it.each([
    [new Error("ENOENT: no such file or directory, lstat '/repo/foo.ts'"), true],
    [new Error('no such file or directory'), true],
    [new Error("This Session's worktree folder no longer exists."), false],
    [new Error('EACCES: permission denied'), false],
    [null, false],
  ])('classifies missing-file errors accurately (%#)', (error, expected) => {
    expect(isMissingWorkspaceFileError(error)).toBe(expected)
  })

  it('normalizes bare filenames and preserves directory segments for partial paths', () => {
    expect(workspaceFileResolutionQuery('change-request-snapshot-follower.ts')).toBe(
      'change-request-snapshot-follower.ts',
    )
    expect(workspaceFileResolutionQuery('application/change-request-snapshot-follower.ts')).toBe(
      'application/change-request-snapshot-follower.ts',
    )
    expect(workspaceFileResolutionQuery('./pr/SKILL.md')).toBe('pr/SKILL.md')
  })

  it('resolves unique bare filenames and partial suffix paths without matching substrings', () => {
    expect(matchWorkspaceFileCandidates(ENTRIES, 'change-request-snapshot-follower.ts')).toEqual([
      ENTRIES[0],
    ])
    expect(
      matchWorkspaceFileCandidates(ENTRIES, 'application/change-request-snapshot-follower.ts'),
    ).toEqual([ENTRIES[0]])
    expect(matchWorkspaceFileCandidates(ENTRIES, 'snapshot-follower.ts')).toEqual([])
  })

  it('returns sorted candidates when multiple workspace files match, shallowest first', () => {
    expect(matchWorkspaceFileCandidates(ENTRIES, 'SKILL.md').map((entry) => entry.path)).toEqual([
      'docs/pr/SKILL.md',
      '.agents/skills/pr/SKILL.md',
      '.agents/skills/ready/SKILL.md',
    ])
    expect(matchWorkspaceFileCandidates(ENTRIES, 'pr/SKILL.md').map((entry) => entry.path)).toEqual(
      ['docs/pr/SKILL.md', '.agents/skills/pr/SKILL.md'],
    )
  })

  it('falls back to case-insensitive suffix matching when exact case has no hit', () => {
    expect(matchWorkspaceFileCandidates(ENTRIES, 'readme.md').map((entry) => entry.path)).toEqual([
      'src/shared/utils/README.md',
    ])
  })
})
