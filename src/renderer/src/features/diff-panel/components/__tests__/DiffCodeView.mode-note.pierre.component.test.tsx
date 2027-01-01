import type { GitFileDiff } from '@shared/types/git'
import { render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DiffCodeView } from '../DiffCodeView'
import { FileTree } from '../FileTree'

// Pierre's own CodeView and card headers; jsdom has no worker for its highlighter pool.
vi.mock('@pierre/diffs/react', async (importOriginal) => {
  const pierre = await importOriginal<typeof import('@pierre/diffs/react')>()
  return {
    ...pierre,
    CodeView: (props: ComponentProps<typeof pierre.CodeView>) => (
      <pierre.CodeView {...props} disableWorkerPool />
    ),
    WorkerPoolContextProvider: ({ children }: { readonly children: ReactNode }) => children,
    useWorkerPool: () => undefined,
  }
})

const VIEW_OPTIONS = { syntaxTheme: 'github-dark', diffView: 'unified', wrapLines: false } as const
const REVIEW = {
  comments: [],
  activeCommentLocation: null,
  onSetActiveComment: vi.fn(),
  onAddSingleComment: vi.fn(),
  onAddToReview: vi.fn(),
  onRemoveComment: vi.fn(),
}

const MODE_ONLY = {
  path: 'run.sh',
  additions: 0,
  deletions: 0,
  diff: 'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n',
} satisfies GitFileDiff

const MODE_AND_LINES = {
  path: 'tool.sh',
  additions: 1,
  deletions: 0,
  diff: 'diff --git a/tool.sh b/tool.sh\nold mode 100644\nnew mode 100755\nindex 1..2\n--- a/tool.sh\n+++ b/tool.sh\n@@ -1 +1,2 @@\n a\n+b\n',
} satisfies GitFileDiff

/** The note beside each card's title, by its title. */
function cardNotes(container: HTMLElement) {
  const notes = new Map<string, string>()
  for (const card of container.querySelectorAll('diffs-container')) {
    const title = card.shadowRoot?.querySelector('[data-diffs-header] [data-title]')?.textContent
    const suffix = card.querySelector('[slot="header-filename-suffix"]')?.textContent ?? ''
    if (title !== undefined) notes.set(title, suffix)
  }
  return notes
}

describe('a change of file mode alone', () => {
  /*
   * A mode-only change read "M" with no counts beside an empty card: nothing said what changed.
   * It is said where a binary file says "Binary", on its card and its navigator row.
   */
  it('names the old and new mode on its card', async () => {
    const view = render(
      <DiffCodeView
        files={[MODE_ONLY, MODE_AND_LINES]}
        isLoading={false}
        loadError={null}
        onRetryLoad={vi.fn()}
        viewOptions={VIEW_OPTIONS}
        review={REVIEW}
      />,
    )

    await waitFor(() => expect(cardNotes(view.container).size).toBe(2))
    expect(Object.fromEntries(cardNotes(view.container))).toEqual({
      'run.sh': 'Mode 100644 → 100755',
      'tool.sh': '',
    })
  })

  it('names the old and new mode on its navigator row', () => {
    render(<FileTree files={[MODE_ONLY, MODE_AND_LINES]} onFileClick={vi.fn()} />)

    expect(screen.getByText('run.sh').closest<HTMLElement>('[role="treeitem"]')).toHaveTextContent(
      'run.shMode 100644 → 100755M',
    )
    expect(screen.getByText('tool.sh').closest<HTMLElement>('[role="treeitem"]')).toHaveTextContent(
      'tool.sh+1-0M',
    )
  })
})
