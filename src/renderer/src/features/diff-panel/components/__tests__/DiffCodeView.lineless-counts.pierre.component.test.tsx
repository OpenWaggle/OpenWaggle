import type { GitFileDiff } from '@shared/types/git'
import { render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DiffCodeView } from '../DiffCodeView'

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
  path: 'mode.sh',
  additions: 0,
  deletions: 0,
  diff: 'diff --git a/mode.sh b/mode.sh\nold mode 100644\nnew mode 100755\n',
} satisfies GitFileDiff

const PURE_RENAME = {
  path: 'pure new.txt',
  additions: 0,
  deletions: 0,
  diff: 'diff --git a/pure old.txt b/pure new.txt\nsimilarity index 100%\nrename from pure old.txt\nrename to pure new.txt\n',
} satisfies GitFileDiff

const EDITED = {
  path: 'edited.txt',
  additions: 1,
  deletions: 0,
  diff: 'diff --git a/edited.txt b/edited.txt\n--- a/edited.txt\n+++ b/edited.txt\n@@ -1 +1,2 @@\n e1\n+e2\n',
} satisfies GitFileDiff

const REMOVED_LINE = {
  path: 'trimmed.txt',
  additions: 0,
  deletions: 1,
  diff: 'diff --git a/trimmed.txt b/trimmed.txt\n--- a/trimmed.txt\n+++ b/trimmed.txt\n@@ -1,2 +1 @@\n t1\n-t2\n',
} satisfies GitFileDiff

const BINARY = {
  path: 'bin.dat',
  additions: 0,
  deletions: 0,
  omitted: 'binary',
  diff: 'diff --git a/bin.dat b/bin.dat\nindex 1a2b3c4..5d6e7f8 100644\nBinary files a/bin.dat and b/bin.dat differ\n',
} satisfies GitFileDiff

/** The counts a card's header shows, by its title. */
function shownCounts(container: HTMLElement) {
  const counts = new Map<string, string>()
  for (const card of container.querySelectorAll('diffs-container')) {
    const header = card.shadowRoot?.querySelector('[data-diffs-header]')
    const title = header?.querySelector('[data-title]')?.textContent ?? ''
    const shown = [
      ...(header?.querySelectorAll<HTMLElement>('[data-deletions-count], [data-additions-count]') ??
        []),
    ].filter((count) => !count.hidden)
    counts.set(title, shown.map((count) => count.textContent).join(' '))
  }
  return counts
}

describe('the counts in a Changes card header', () => {
  /*
   * QA round 16: a mode-only change and a pure rename read "-0 +0" in their card headers, while
   * the file navigator beside them shows no counts for those rows. Pierre draws a diff card's
   * counts from its hunks, so a card without hunks gets both zeros.
   */
  it('shows none for a file without added or removed lines, and keeps them for the rest', async () => {
    const view = render(
      <DiffCodeView
        files={[MODE_ONLY, PURE_RENAME, EDITED, REMOVED_LINE, BINARY]}
        isLoading={false}
        loadError={null}
        onRetryLoad={vi.fn()}
        viewOptions={VIEW_OPTIONS}
        review={REVIEW}
      />,
    )

    await waitFor(() => expect(shownCounts(view.container).size).toBe(5))
    expect(Object.fromEntries(shownCounts(view.container))).toEqual({
      'mode.sh': '',
      'pure new.txt': '',
      'edited.txt': '+1',
      'trimmed.txt': '-1',
      'bin.dat': '',
    })
    // A binary card keeps its note.
    expect(screen.getByText('Binary')).toBeInTheDocument()
  })
})
