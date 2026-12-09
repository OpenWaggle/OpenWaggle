import type { GitFileDiff } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FileTree } from '../FileTree'

/** How much faster than the name the note must shrink: in practice the name keeps its width. */
const NOTE_GIVES_WAY_FACTOR = 100

function newFile(path: string, lines: readonly string[], omitted?: GitFileDiff['omitted']) {
  const body =
    omitted === undefined
      ? `@@ -0,0 +1,${String(lines.length)} @@\n${lines.map((line) => `+${line}`).join('\n')}\n`
      : ''
  return {
    path,
    diff: `diff --git a/${path} b/${path}\nnew file mode 100644\n${body}`,
    additions: lines.length,
    deletions: 0,
    ...(omitted === undefined ? {} : { omitted }),
  } satisfies GitFileDiff
}

/*
 * Untracked files are listed in the Changes panel (Question 32). A file listed without content says
 * why, and the untracked files past the Session Host's listing bound are counted under the tree.
 */
describe('Changed-file navigator rows for untracked files', () => {
  it('lists an untracked file as a new file with its additions, and opens it', () => {
    const onFileClick = vi.fn()
    render(<FileTree files={[newFile('notes.md', ['one', 'two'])]} onFileClick={onFileClick} />)

    const row = screen.getByRole('treeitem', { name: /notes\.md/ })
    expect(row).toHaveTextContent('+2')
    expect(screen.getByRole('img', { name: 'added' })).toHaveTextContent('A')
    fireEvent.click(screen.getByText('notes.md'))
    expect(onFileClick).toHaveBeenCalledWith('notes.md')
  })

  it('says why a file is listed without content', () => {
    render(
      <FileTree
        files={[
          newFile('big.log', ['x', 'y'], 'too-large'),
          newFile('image.png', [], 'binary'),
          newFile('gone.txt', [], 'unreadable'),
          newFile('vendor/', [], 'nested-repository'),
        ]}
        onFileClick={vi.fn()}
      />,
    )

    expect(screen.getByRole('treeitem', { name: /big\.log/ })).toHaveTextContent(
      'Too large to show',
    )
    expect(screen.getByRole('treeitem', { name: /image\.png/ })).toHaveTextContent('Binary')
    expect(screen.getByRole('treeitem', { name: /gone\.txt/ })).toHaveTextContent(
      'Could not be read',
    )
    expect(screen.getByRole('treeitem', { name: /vendor/ })).toHaveTextContent('Nested repository')
  })

  it('counts the untracked files it does not list', () => {
    const { rerender } = render(
      <FileTree
        files={[newFile('a.js', ['a'])]}
        untracked={{ notListed: 1_234, unavailable: false }}
        onFileClick={vi.fn()}
      />,
    )
    expect(screen.getByText('1,234 more untracked files not listed')).toBeInTheDocument()

    rerender(
      <FileTree
        files={[newFile('a.js', ['a'])]}
        untracked={{ notListed: 1, unavailable: false }}
        onFileClick={vi.fn()}
      />,
    )
    expect(screen.getByText('1 more untracked file not listed')).toBeInTheDocument()

    rerender(<FileTree files={[newFile('a.js', ['a'])]} onFileClick={vi.fn()} />)
    expect(screen.queryByText(/not listed/u)).not.toBeInTheDocument()
  })

  it('shows and opens both a deleted file and the folder of new files that replaced it', () => {
    const onFileClick = vi.fn()
    render(
      <FileTree
        files={[
          {
            path: 'a.txt',
            diff: 'diff --git a/a.txt b/a.txt\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-old\n',
            additions: 0,
            deletions: 1,
          },
          newFile('a.txt/x', ['x']),
          newFile('a.txt/y', ['y']),
        ]}
        onFileClick={onFileClick}
      />,
    )

    for (const name of ['x', 'y']) fireEvent.click(screen.getByText(name))
    const [folderRow, fileRow] = screen.getAllByRole('treeitem', { name: /^a\.txt/ })
    expect(folderRow).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(fileRow ?? document.body)

    expect(onFileClick.mock.calls).toEqual([['a.txt/x'], ['a.txt/y'], ['a.txt']])
  })

  /*
   * jsdom lays nothing out, so this pins what keeps the name readable in a 220 px navigator: the
   * note gives way long before the name does, and its whole text stays its title and in the row.
   */
  it('keeps the file name readable beside the longest note in a narrow navigator', () => {
    render(
      <div style={{ width: 220 }}>
        <FileTree files={[newFile('big.txt', ['x'], 'too-large')]} onFileClick={vi.fn()} />
      </div>,
    )

    const name = screen.getByText('big.txt')
    const note = screen.getByText('Too large to show')
    const shrink = (element: HTMLElement) => Number(getComputedStyle(element).flexShrink || 1)
    expect(shrink(note)).toBeGreaterThanOrEqual(NOTE_GIVES_WAY_FACTOR * shrink(name))
    expect(getComputedStyle(note).minWidth).toBe('0px')
    expect(note).toHaveAttribute('title', 'Too large to show')
    expect(screen.getByRole('treeitem', { name: /big\.txt/ })).toHaveTextContent(
      'big.txtToo large to show+1',
    )
  })
})
