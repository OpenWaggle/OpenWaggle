import type { GitFileDiff } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FileTree } from '../FileTree'

function edited(path: string) {
  return {
    path,
    additions: 1,
    deletions: 0,
    diff: `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n a\n+b\n`,
  } satisfies GitFileDiff
}

describe('the Changes navigator rows on a Session switch', () => {
  /*
   * QA round 17: for one frame after a Session switch the first row's label was blank beside the
   * new card. Its rows had `content-visibility: auto`, which lets Chromium skip painting a row in
   * the frame it is inserted, until it has found the row on screen. jsdom paints nothing, so the
   * test pins what the fix removed: no row asks Chromium to skip it. The rows are virtualized.
   */
  it('draws the rows of the new Session in the frame they mount', () => {
    const view = render(<FileTree files={[edited('one.ts')]} onFileClick={vi.fn()} />)
    view.rerender(<FileTree files={[edited('two.ts'), edited('three.ts')]} onFileClick={vi.fn()} />)

    for (const row of screen.getAllByRole('treeitem')) {
      expect(row.style.contentVisibility).toBe('')
      expect(row.style.containIntrinsicSize).toBe('')
    }
    expect(screen.getAllByRole('treeitem').map((row) => row.textContent)).toEqual([
      'three.ts+1-0M',
      'two.ts+1-0M',
    ])
  })
})
