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
const ADDITIONS_COLOR = 'var(--color-diff-add-mark)'
const DELETIONS_COLOR = 'var(--color-diff-remove-text)'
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

const BOTH = {
  path: 'both.txt',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/both.txt b/both.txt\n--- a/both.txt\n+++ b/both.txt\n@@ -1,2 +1,2 @@\n b1\n-b2\n+b3\n',
} satisfies GitFileDiff

const SUBMODULE = {
  path: 'lib',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/lib b/lib\nindex 16a15d7..b1d8b02 160000\n--- a/lib\n+++ b/lib\n@@ -1 +1 @@\n-Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe\n+Subproject commit b1d8b02958fbb3de078fd24e8d7f7a81c7429dff\n',
} satisfies GitFileDiff

/** A submodule whose commit stayed and whose checkout holds edits: Git writes no index line. */
const DIRTY_SUBMODULE = {
  path: 'tools',
  additions: 1,
  deletions: 1,
  diff: 'diff --git a/tools b/tools\n--- a/tools\n+++ b/tools\n@@ -1 +1 @@\n-Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe\n+Subproject commit 16a15d7245fda576d4799698f8cbe3e21c3bdffe-dirty\n',
} satisfies GitFileDiff

/** A file that replaced a submodule: one row of both sections (typeChangePatch), +3 as Status counts it. */
const SUBMODULE_TO_FILE = {
  path: 'vendor',
  additions: 3,
  deletions: 0,
  diff: 'diff --git a/vendor b/vendor\nold mode 160000\nnew mode 100644\nindex 689b99a..4cb29ea\n--- a/vendor\n+++ b/vendor\n@@ -1 +1,3 @@\n-Subproject commit 689b99a746eff7ad75320fbd28201c4d5db8f56a\n+one\n+two\n+three\n',
} satisfies GitFileDiff

/** A submodule that replaced a file of two lines: -2. */
const FILE_TO_SUBMODULE = {
  path: 'plugins',
  additions: 0,
  deletions: 2,
  diff: 'diff --git a/plugins b/plugins\nold mode 100644\nnew mode 160000\nindex 4cb29ea..689b99a\n--- a/plugins\n+++ b/plugins\n@@ -1,2 +1 @@\n-first\n-second\n+Subproject commit 689b99a746eff7ad75320fbd28201c4d5db8f56a\n',
} satisfies GitFileDiff

/** Real Git two-section output for a file replaced by a submodule (file deleted, gitlink created). */
const TWO_SECTION_FILE_TO_SUBMODULE = {
  path: 'vendor-two',
  additions: 0,
  deletions: 2,
  diff: 'diff --git a/vendor-two b/vendor-two\ndeleted file mode 100644\nindex 4cb29ea..0000000\n--- a/vendor-two\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-first\n-second\ndiff --git a/vendor-two b/vendor-two\nnew file mode 160000\nindex 0000000..689b99a\n--- /dev/null\n+++ b/vendor-two\n@@ -0,0 +1 @@\n+Subproject commit 689b99a746eff7ad75320fbd28201c4d5db8f56a\n',
} satisfies GitFileDiff

const BINARY = {
  path: 'bin.dat',
  additions: 0,
  deletions: 0,
  omitted: 'binary',
  diff: 'diff --git a/bin.dat b/bin.dat\nindex 1a2b3c4..5d6e7f8 100644\nBinary files a/bin.dat and b/bin.dat differ\n',
} satisfies GitFileDiff

/** A card's header, by its title. */
function headersByTitle(container: HTMLElement) {
  const headers = new Map<string, Element>()
  for (const card of container.querySelectorAll('diffs-container')) {
    const header = card.shadowRoot?.querySelector('[data-diffs-header]')
    if (header) headers.set(header.querySelector('[data-title]')?.textContent ?? '', header)
  }
  return headers
}

/**
 * The counts a header shows, in the order its flex row lays them out: by CSS order, then by
 * position, as a browser does. Pierre writes them deletions first.
 */
function shownCounts(header: Element) {
  const counts = [
    ...header.querySelectorAll<HTMLElement>('[data-deletions-count], [data-additions-count]'),
  ]
  return counts
    .map((count, position) => ({ count, position, order: Number(count.style.order || '0') }))
    .filter(({ count }) => !count.hidden)
    .sort((left, right) => left.order - right.order || left.position - right.position)
    .map(({ count }) => count)
}

const SUBPROJECT_LINE = /Subproject commit 689b99a7/gu

/** What the cards draw, headers and lines, inside their shadow roots. */
function cardsText(container: HTMLElement) {
  return [...container.querySelectorAll('diffs-container')]
    .map((card) => card.shadowRoot?.textContent ?? '')
    .join('\n')
}

function countsByTitle(container: HTMLElement) {
  return Object.fromEntries(
    [...headersByTitle(container)].map(([title, header]) => [
      title,
      shownCounts(header)
        .map((count) => count.textContent)
        .join(' '),
    ]),
  )
}

function cardsElement(files: readonly GitFileDiff[], diffView: 'unified' | 'split' = 'unified') {
  return (
    <DiffCodeView
      files={files}
      isLoading={false}
      loadError={null}
      onRetryLoad={vi.fn()}
      viewOptions={{ ...VIEW_OPTIONS, diffView }}
      review={REVIEW}
    />
  )
}

function renderCards(files: readonly GitFileDiff[], diffView: 'unified' | 'split' = 'unified') {
  return render(cardsElement(files, diffView))
}

describe('the counts in a Changes card header', () => {
  /*
   * In the narrow Changes panel the change-type icon sat over the "+N" count. Each card's shadow
   * root gets one rule that hides the icon below a width, measured on the card itself, so it holds
   * as the panel is resized (jsdom has no container queries, so the rule's text is what is checked).
   */
  it('gives each card one rule that hides the change icon when the card is narrow', async () => {
    const view = renderCards([EDITED, BOTH])

    await waitFor(() => expect(headersByTitle(view.container).size).toBe(2))
    view.rerender(cardsElement([EDITED, BOTH]))
    await waitFor(() => expect(headersByTitle(view.container).size).toBe(2))
    for (const card of view.container.querySelectorAll('diffs-container')) {
      const rules = card.shadowRoot?.querySelectorAll('style[data-openwaggle-narrow-header]')
      expect(rules).toHaveLength(1)
      expect(rules?.[0]?.textContent).toContain('container-type:inline-size')
      expect(rules?.[0]?.textContent).toContain('[data-change-icon]{display:none}')
    }
  })

  /*
   * QA round 16: a mode-only change and a pure rename read "-0 +0" in their card headers, while
   * the file navigator beside them shows no counts for those rows. Pierre draws a diff card's
   * counts from its hunks, so a card without hunks gets both zeros.
   */
  it('shows none for a file without added or removed lines, and keeps them for the rest', async () => {
    const view = renderCards([MODE_ONLY, PURE_RENAME, EDITED, REMOVED_LINE, BINARY])

    await waitFor(() => expect(headersByTitle(view.container).size).toBe(5))
    expect(countsByTitle(view.container)).toEqual({
      'mode.sh': '',
      'pure new.txt': '',
      'edited.txt': '+1 -0',
      'trimmed.txt': '+0 -1',
      'bin.dat': '',
    })
    // A binary card keeps its note.
    expect(screen.getByText('Binary')).toBeInTheDocument()
  })

  /*
   * Pierre writes a card's counts "-d +a", where the navigator, the Turn picker and the commit
   * dialog write "+a -d". The card's sticky header orders them by CSS in its flex row, in each
   * layout, and colours them as the navigator does. This also catches a Pierre update that
   * renames the count attributes: the card would then show no counts here.
   */
  it.each(['unified', 'split'] as const)(
    'reads "+a -d" in the navigator\'s colours in the %s layout',
    async (diffView) => {
      const view = renderCards([BOTH, MODE_ONLY, BINARY], diffView)

      await waitFor(() => expect(headersByTitle(view.container).size).toBe(3))
      const header = headersByTitle(view.container).get('both.txt')
      expect(header).toHaveAttribute('data-sticky')
      const counts = header ? shownCounts(header) : []
      expect(counts.map((count) => count.textContent)).toEqual(['+1', '-1'])
      expect(counts.map((count) => count.style.color)).toEqual([ADDITIONS_COLOR, DELETIONS_COLOR])
      // Only their style changes: Pierre's nodes keep their places.
      expect(
        [...(header?.querySelector('[data-metadata]')?.children ?? [])].map(
          (child) =>
            ['data-deletions-count', 'data-additions-count'].find((name) =>
              child.hasAttribute(name),
            ) ?? child.tagName.toLowerCase(),
        ),
      ).toEqual(['data-deletions-count', 'data-additions-count', 'slot'])
      expect(countsByTitle(view.container)).toMatchObject({ 'mode.sh': '', 'bin.dat': '' })
      expect(screen.getByText('Binary')).toBeInTheDocument()
    },
  )

  /*
   * QA round 17: a moved submodule's card read "+1 −1", its two "Subproject commit" lines, which
   * are no lines of a file. Its card has no counts and says "Submodule", as a binary card says
   * "Binary".
   */
  it('shows none for a submodule, moved or holding edits, and says Submodule', async () => {
    const view = renderCards([SUBMODULE, DIRTY_SUBMODULE, BOTH])

    await waitFor(() => expect(headersByTitle(view.container).size).toBe(3))
    expect(countsByTitle(view.container)).toEqual({ lib: '', tools: '', 'both.txt': '+1 -1' })
    expect(screen.getAllByText('Submodule')).toHaveLength(2)
  })

  /*
   * Review round 3 of #610. A type change between a submodule and a file counts the file's lines
   * only, but Pierre counted the submodule side's "Subproject commit" line too, so the card read
   * "+3 -1" beside a row that reads "+3". The card still draws that line, which says what was there.
   */
  it.each(['unified', 'split'] as const)(
    'shows only the file’s counts for a type change with a submodule in the %s layout',
    async (diffView) => {
      const view = renderCards([SUBMODULE_TO_FILE, FILE_TO_SUBMODULE, BOTH], diffView)

      await waitFor(() => expect(headersByTitle(view.container).size).toBe(3))
      expect(countsByTitle(view.container)).toEqual({
        vendor: '+3 -0',
        plugins: '+0 -2',
        'both.txt': '+1 -1',
      })
      // Each card still draws its "Subproject commit" line.
      await waitFor(() => expect(cardsText(view.container).match(SUBPROJECT_LINE)).toHaveLength(2))
      expect(screen.queryByText('Submodule')).not.toBeInTheDocument()
    },
  )

  it('hides the submodule side on real Git two-section file-to-submodule patches', async () => {
    const view = renderCards([TWO_SECTION_FILE_TO_SUBMODULE, BOTH])

    await waitFor(() => expect(headersByTitle(view.container).size).toBe(2))
    expect(countsByTitle(view.container)).toEqual({
      'vendor-two': '+0 -2',
      'both.txt': '+1 -1',
    })
  })

  it('removes the injected zero-count span when a card updates from one-sided to both sides', async () => {
    const view = renderCards([EDITED])

    await waitFor(() => expect(countsByTitle(view.container)).toEqual({ 'edited.txt': '+1 -0' }))
    const updated = {
      ...BOTH,
      path: EDITED.path,
      diff: BOTH.diff.replaceAll('both.txt', EDITED.path),
    } satisfies GitFileDiff
    view.rerender(
      <DiffCodeView
        files={[updated]}
        isLoading={false}
        loadError={null}
        onRetryLoad={vi.fn()}
        viewOptions={VIEW_OPTIONS}
        review={REVIEW}
      />,
    )

    await waitFor(() => expect(countsByTitle(view.container)).toEqual({ 'edited.txt': '+1 -1' }))
    const header = headersByTitle(view.container).get(EDITED.path)
    expect(header?.querySelectorAll('[data-openwaggle-zero-count]')).toHaveLength(0)
  })
})
