import type { GitFileDiff } from '@shared/types/git'
import { describe, expect, it, vi } from 'vitest'
import {
  buildHunkActionAnnotations,
  hunkActionsSignature,
  type LocalHunkActionHandlers,
  mergeAnnotationsByPath,
} from '../hunk-actions'

function handlers(overrides: Partial<LocalHunkActionHandlers> = {}) {
  return {
    canStageFile: () => true,
    canUnstageFile: () => false,
    canRevertFile: () => true,
    onStageHunk: vi.fn(),
    onUnstageHunk: vi.fn(),
    onRevertHunk: vi.fn(),
    ...overrides,
  } satisfies LocalHunkActionHandlers
}

const TWO_SECTIONS = {
  path: 'src/a.ts',
  additions: 2,
  deletions: 2,
  diff: [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -3,3 +3,3 @@',
    ' keep',
    '-old',
    '+new',
    '@@ -20,2 +20,0 @@',
    '-gone one',
    '-gone two',
    '',
  ].join('\n'),
} satisfies GitFileDiff

describe('section action annotations', () => {
  it('anchors one bar per section under its first line, on the side that has lines', () => {
    const files = [TWO_SECTIONS]
    const signature = hunkActionsSignature(files, handlers())

    const byPath = buildHunkActionAnnotations(files, signature)

    expect(byPath.get('src/a.ts')).toEqual([
      {
        side: 'additions',
        lineNumber: 3,
        metadata: {
          kind: 'hunk-actions',
          filePath: 'src/a.ts',
          hunkIndex: 0,
          hunkActionsKey: 'SR',
        },
      },
      {
        side: 'deletions',
        lineNumber: 20,
        metadata: {
          kind: 'hunk-actions',
          filePath: 'src/a.ts',
          hunkIndex: 1,
          hunkActionsKey: 'SR',
        },
      },
    ])
  })

  it('moves the signature when what a bar offers moves, and draws no bar for a file with no action', () => {
    const files = [TWO_SECTIONS]
    const staged = hunkActionsSignature(
      files,
      handlers({ canStageFile: () => false, canUnstageFile: () => true }),
    )

    expect(staged).not.toBe(hunkActionsSignature(files, handlers()))
    const none = hunkActionsSignature(
      files,
      handlers({ canStageFile: () => false, canRevertFile: () => false }),
    )
    expect(buildHunkActionAnnotations(files, none).size).toBe(0)
    expect(buildHunkActionAnnotations(files, '').size).toBe(0)
  })

  it('draws no bar for a file listed without its lines', () => {
    const omitted = { ...TWO_SECTIONS, omitted: 'too-large' } satisfies GitFileDiff
    const signature = hunkActionsSignature([omitted], handlers())

    expect(buildHunkActionAnnotations([omitted], signature).size).toBe(0)
  })

  it('appends the section bars after the comment rows of the same file', () => {
    const comment = {
      side: 'additions' as const,
      lineNumber: 3,
      metadata: { kind: 'pending' as const, filePath: 'src/a.ts', commentId: 'c1' },
    }
    const base = new Map([['src/a.ts', [comment]]])
    const bars = buildHunkActionAnnotations(
      [TWO_SECTIONS],
      hunkActionsSignature([TWO_SECTIONS], handlers()),
    )

    const merged = mergeAnnotationsByPath(base, bars)

    expect(merged.get('src/a.ts')?.[0]).toBe(comment)
    expect(merged.get('src/a.ts')).toHaveLength(3)
    expect(mergeAnnotationsByPath(base, new Map())).toBe(base)
  })
})
