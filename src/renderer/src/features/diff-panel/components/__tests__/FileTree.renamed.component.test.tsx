import type { GitFileDiff } from '@shared/types/git'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FileTree } from '../FileTree'

const PURE_RENAME = {
  path: 'new.txt',
  additions: 0,
  deletions: 0,
  diff: 'diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n',
} satisfies GitFileDiff

const EDITED_RENAME = {
  path: 'moved.ts',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/was.ts b/moved.ts\nsimilarity index 80%\nrename from was.ts\nrename to moved.ts\nindex 1..2 100644\n--- a/was.ts\n+++ b/moved.ts\n@@ -1 +1 @@\n-a\n+b\n',
} satisfies GitFileDiff

// Git writes a copy only with copy detection, which no diff the panel reads asks for. Its card
// reads it as Pierre parses it: a rename, "a.txt → b.txt".
const COPY = {
  path: 'copied.txt',
  additions: 0,
  deletions: 0,
  diff: 'diff --git a/source.txt b/copied.txt\nsimilarity index 100%\ncopy from source.txt\ncopy to copied.txt\n',
} satisfies GitFileDiff

const EDITED = {
  path: 'edited.ts',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/edited.ts b/edited.ts\nindex 1..2 100644\n--- a/edited.ts\n+++ b/edited.ts\n@@ -1 +1 @@\n-a\n+b\n',
} satisfies GitFileDiff

function statusOf(path: string) {
  const row = screen.getByText(path).closest<HTMLElement>('[role="treeitem"]')
  if (row === null) throw new Error(`no navigator row for ${path}`)
  return within(row).getByRole('img')
}

describe('a renamed file in the Changes navigator', () => {
  /*
   * A rename read "M" in the navigator while its card showed the rename icon with "old → new" and
   * the commit dialog coloured it as renamed.
   */
  it('reads R, coloured as the commit dialog colours a rename, with or without edits', () => {
    render(<FileTree files={[PURE_RENAME, EDITED_RENAME, COPY, EDITED]} onFileClick={vi.fn()} />)

    for (const path of ['new.txt', 'moved.ts', 'copied.txt']) {
      expect(statusOf(path)).toHaveAccessibleName('renamed')
      expect(statusOf(path)).toHaveTextContent('R')
      expect(statusOf(path)).toHaveClass('text-accent')
    }
    expect(statusOf('edited.ts')).toHaveAccessibleName('modified')
    expect(statusOf('edited.ts')).toHaveTextContent('M')
  })
})
