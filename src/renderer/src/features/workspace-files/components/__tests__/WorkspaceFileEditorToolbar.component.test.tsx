import type { WorkspaceTextFileReadResult } from '@shared/types/workspace-files'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceFileEditorToolbar } from '../WorkspaceFileEditorToolbar'
import type { EditorToolbarState } from '../workspace-toolbar-types'

const file: WorkspaceTextFileReadResult = {
  path: 'src/example.ts',
  basename: 'example.ts',
  size: 24,
  modifiedAt: 1,
  revision: 'revision-1',
  mimeType: 'text/typescript',
  previewKind: 'text',
  content: 'first line\n',
  language: 'typescript',
  documentVersion: 0,
  fidelity: {
    encoding: 'utf-8',
    lineEnding: 'lf',
    finalNewline: true,
    indentStyle: 'space',
    indentSize: 2,
    editorConfigApplied: false,
  },
}

const baseState: EditorToolbarState = {
  status: 'saved',
  errorMessage: null,
  wordWrap: false,
  canPreview: false,
  preview: false,
  language: 'typescript',
  encoding: 'utf-8',
  lineEnding: 'lf',
  focusedEdit: true,
}

function toolbarActions() {
  return {
    onReload: vi.fn(),
    onCompare: vi.fn(),
    onRestoreDraft: vi.fn(),
    onRetry: vi.fn(),
    onToggleWrap: vi.fn(),
    onTogglePreview: vi.fn(),
    onLanguageChange: vi.fn(),
    onAssociateLanguagePattern: vi.fn(),
    onReopenEncoding: vi.fn(),
    onSaveEncoding: vi.fn(),
    onBeginEdit: vi.fn(),
    onFinishEdit: vi.fn(),
  }
}

function renderToolbar(state: Partial<EditorToolbarState> = {}, actions = toolbarActions()) {
  render(
    <WorkspaceFileEditorToolbar file={file} state={{ ...baseState, ...state }} actions={actions} />,
  )
  return actions
}

// jsdom lays nothing out. This gives each part of the toolbar the width it has at 100% scale, and
// the toolbar the room a test asks for. There are no gaps or paddings: the four controls take 166.
const PART_WIDTHS: Record<string, number> = {
  language: 24,
  overflow: 24,
  wrap: 24,
  encoding: 53,
  preview: 80,
  recovery: 190,
  edit: 65,
  status: 70,
  lineEnding: 20,
  indent: 70,
}

function giveToolbarRoom(width: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const key = this.dataset.fit?.replace('edit-compact', 'language')
    return new DOMRect(0, 0, key ? (PART_WIDTHS[key] ?? 0) : 0, 24)
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('h-9') ? width : 0
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

// The toolbar clips what it holds (`overflow: hidden`), so a menu drawn inside it never showed.
// A panel in the top layer is placed against the window and is not clipped by an ancestor.
describe('WorkspaceFileEditorToolbar menus', () => {
  it('draws the language menu in the top layer, against the window', () => {
    renderToolbar()

    fireEvent.click(screen.getByRole('button', { name: 'TypeScript' }))

    const panel = screen.getByRole('dialog', { name: 'Choose file language' })
    expect(panel).toHaveAttribute('popover', 'manual')
    expect(panel).toHaveStyle({ position: 'fixed' })
  })

  // The search field used to take focus while the panel was still inside the toolbar, which
  // scrolled the toolbar sideways. The panel's own focus step runs once it is in the top layer.
  it('focuses the language search once the menu is open', async () => {
    renderToolbar()

    fireEvent.click(screen.getByRole('button', { name: 'TypeScript' }))

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Search languages' })).toHaveFocus(),
    )
  })

  it('draws the encoding menu in the top layer, against the window', () => {
    renderToolbar()

    fireEvent.click(screen.getByRole('button', { name: /UTF-8/ }))

    const panel = screen.getByRole('menu')
    expect(panel).toHaveAttribute('popover', 'manual')
    expect(panel).toHaveStyle({ position: 'fixed' })
  })
})

// The toolbar used to clip what it held: with the file tree open, the encoding button was cut by
// the edge of the panel and could not be clicked. What does not fit moves to a "…" menu instead.
describe('WorkspaceFileEditorToolbar in a narrow panel', () => {
  it('keeps every control in the row when there is room', () => {
    giveToolbarRoom(600)
    renderToolbar()

    expect(screen.getByRole('button', { name: /UTF-8/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Toggle word wrap' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /More editor actions/ })).not.toBeInTheDocument()
  })

  it('moves the encoding into the "…" menu first, and its choices still work', () => {
    giveToolbarRoom(160)
    const actions = renderToolbar()

    expect(screen.queryByRole('button', { name: /UTF-8/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Toggle word wrap' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'More editor actions' }))
    // The menu lists the encoding twice: to reopen the file with, and to save it with.
    const [, saveWith] = screen.getAllByRole('menuitem', { name: 'UTF-16LE' })
    if (!saveWith) throw new Error('Expected the save-with entry.')
    fireEvent.click(saveWith)

    expect(actions.onSaveEncoding).toHaveBeenCalledExactlyOnceWith('utf-16le')
  })

  it('then moves the word wrap, as a checkable item, and the Edit button keeps its name as an icon', () => {
    giveToolbarRoom(100)
    const actions = renderToolbar({ wordWrap: true })

    expect(screen.queryByRole('button', { name: 'Toggle word wrap' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' }).textContent).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'More editor actions' }))
    const wrap = screen.getByRole('menuitemcheckbox', { name: 'Word wrap' })
    expect(wrap).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(wrap)

    expect(actions.onToggleWrap).toHaveBeenCalledOnce()
  })

  it('holds the recovery actions of a conflict in the menu and marks the button', () => {
    giveToolbarRoom(100)
    const actions = renderToolbar({ status: 'conflict' })

    const more = screen.getByRole('button', { name: /file changed on disk/ })
    expect(more).toHaveClass('text-error')

    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Use Disk' }))

    expect(actions.onReload).toHaveBeenCalledOnce()
  })

  it('gives way the status text before any control', () => {
    giveToolbarRoom(166)
    renderToolbar()

    // Only the out-of-sight copy the toolbar measures still holds it.
    expect(screen.getByText('Saved').closest('[inert]')).not.toBeNull()
    expect(screen.getByRole('button', { name: /UTF-8/ })).toBeInTheDocument()
  })
})
