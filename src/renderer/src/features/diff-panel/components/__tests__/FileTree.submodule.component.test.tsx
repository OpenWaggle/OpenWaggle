import type { GitFileDiff } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FileTree } from '../FileTree'

const MOVED_SUBMODULE = {
  path: 'lib',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/lib b/lib\nindex 16a15d7..b1d8b02 160000\n--- a/lib\n+++ b/lib\n@@ -1 +1 @@\n-Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe\n+Subproject commit b1d8b02958fbb3de078fd24e8d7f7a81c7429dff\n',
} satisfies GitFileDiff

const ADDED_SUBMODULE = {
  path: 'vendor/dep',
  additions: 1,
  deletions: 0,
  diff: 'diff --git a/vendor/dep b/vendor/dep\nnew file mode 160000\nindex 0000000..b1d8b02\n--- /dev/null\n+++ b/vendor/dep\n@@ -0,0 +1 @@\n+Subproject commit b1d8b02958fbb3de078fd24e8d7f7a81c7429dff\n',
} satisfies GitFileDiff

/** A submodule whose commit stayed and whose checkout holds edits: Git writes no index line. */
const DIRTY_SUBMODULE = {
  path: 'tools',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/tools b/tools\n--- a/tools\n+++ b/tools\n@@ -1 +1 @@\n-Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe\n+Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe-dirty\n',
} satisfies GitFileDiff

const EDITED = {
  path: 'edited.ts',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/edited.ts b/edited.ts\nindex 1..2 100644\n--- a/edited.ts\n+++ b/edited.ts\n@@ -1 +1 @@\n-a\n+b\n',
} satisfies GitFileDiff

function rowText(name: string) {
  return screen.getByText(name).closest<HTMLElement>('[role="treeitem"]')?.textContent
}

describe('a submodule in the Changes navigator', () => {
  /*
   * QA round 17: a moved submodule's card said "+1 −1", its two "Subproject commit" lines, while
   * its row showed nothing. A submodule's commit has no line counts: its row says "Submodule",
   * where a binary file says "Binary", and counts nothing, whatever counts the file carries.
   */
  it('says Submodule without counts, moved or added, and counts the rest', () => {
    render(
      <FileTree
        files={[MOVED_SUBMODULE, ADDED_SUBMODULE, DIRTY_SUBMODULE, EDITED]}
        onFileClick={vi.fn()}
      />,
    )

    expect(rowText('lib')).toBe('libSubmoduleM')
    // Review round 3 (A-P2a): edits inside it, its commit the same.
    expect(rowText('tools')).toBe('toolsSubmoduleM')
    expect(rowText('dep')).toBe('depSubmoduleA')
    expect(rowText('edited.ts')).toBe('edited.ts+1-1M')
  })
})
