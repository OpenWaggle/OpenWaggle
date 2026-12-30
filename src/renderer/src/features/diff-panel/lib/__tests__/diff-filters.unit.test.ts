import type { GitFileDiff } from '@shared/types/git'
import { describe, expect, it } from 'vitest'
import { localViewedStatus } from '../../state/viewed-files-store'
import {
  extractSingleHunkPatch,
  filterDiffFiles,
  isTestFilePath,
  isWhitespaceOnlyDiff,
} from '../diff-filters'

const MULTI_HUNK_PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,3 +1,3 @@',
  ' const a = 1',
  '-const b = 2',
  '+const b = 3',
  ' const c = 4',
  '@@ -10,3 +10,3 @@',
  ' const x = 1',
  '-const y = 2',
  '+const y = 9',
  ' const z = 4',
].join('\n')

describe('diff filters and patch helpers', () => {
  it('detects test files across common conventions', () => {
    expect(isTestFilePath('src/app.unit.test.ts')).toBe(true)
    expect(isTestFilePath('src/__tests__/helper.ts')).toBe(true)
    expect(isTestFilePath('tests/e2e/login.spec.tsx')).toBe(true)
    expect(isTestFilePath('src/components/TestRunner.tsx')).toBe(false)
  })

  it('identifies whitespace-only patches while keeping real edits and header-only diffs', () => {
    const wsOnly = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@',
      '-  const x = 1',
      '+const x = 1',
    ].join('\n')
    const realEdit = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,2 @@',
      '-const x = 1',
      '+const x = 2',
    ].join('\n')

    expect(isWhitespaceOnlyDiff(wsOnly)).toBe(true)
    expect(isWhitespaceOnlyDiff(realEdit)).toBe(false)
    expect(isWhitespaceOnlyDiff('diff --git a/bin.png b/bin.png\nBinary files differ\n')).toBe(
      false,
    )

    // Moving a line between two hunks is a real logic change, never whitespace-only.
    const movedAcrossHunks = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,1 @@',
      '-return early()',
      ' const keep = 1',
      '@@ -10,1 +9,2 @@',
      ' const after = 2',
      '+return early()',
    ].join('\n')
    expect(isWhitespaceOnlyDiff(movedAcrossHunks)).toBe(false)

    // Content lines starting with +++ / --- inside a hunk (e.g. YAML frontmatter) count as edits.
    const yamlSeparatorEdit = [
      'diff --git a/doc.md b/doc.md',
      '--- a/doc.md',
      '+++ b/doc.md',
      '@@ -1,1 +1,2 @@',
      '+---',
      ' title: hi',
    ].join('\n')
    expect(isWhitespaceOnlyDiff(yamlSeparatorEdit)).toBe(false)
  })

  it('filters files by query, test toggle, and whitespace toggle', () => {
    const files: GitFileDiff[] = [
      { path: 'src/app.ts', additions: 1, deletions: 1, diff: MULTI_HUNK_PATCH },
      { path: 'src/app.unit.test.ts', additions: 1, deletions: 0, diff: MULTI_HUNK_PATCH },
      {
        path: 'src/format.ts',
        additions: 1,
        deletions: 1,
        diff: '@@ -1 +1 @@\n-  a()\n+a()\n',
      },
    ]

    expect(
      filterDiffFiles(files, { query: '', hideTests: true, hideWhitespace: true }).map(
        (f) => f.path,
      ),
    ).toEqual(['src/app.ts'])
    expect(
      filterDiffFiles(files, { query: 'format', hideTests: false, hideWhitespace: false }).map(
        (f) => f.path,
      ),
    ).toEqual(['src/format.ts'])
  })

  it('extracts a single hunk with its file headers for partial stage/revert', () => {
    const second = extractSingleHunkPatch(MULTI_HUNK_PATCH, 1)
    expect(second).toContain('diff --git a/src/app.ts b/src/app.ts')
    expect(second).toContain('@@ -10,3 +10,3 @@')
    expect(second).not.toContain('@@ -1,3 +1,3 @@')
    expect(extractSingleHunkPatch(MULTI_HUNK_PATCH, 2)).toBeNull()
  })

  it('marks locally viewed files as changed when their patch hash no longer matches', () => {
    expect(localViewedStatus(undefined, 'hash-1')).toBe('unviewed')
    expect(localViewedStatus({ patchHash: 'hash-1', viewedAt: 1 }, 'hash-1')).toBe('viewed')
    expect(localViewedStatus({ patchHash: 'hash-1', viewedAt: 1 }, 'hash-2')).toBe('changed')
  })
})
