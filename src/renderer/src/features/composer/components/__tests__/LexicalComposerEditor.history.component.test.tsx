import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
} from 'lexical'
import { createRef } from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertSkillReferenceAtActiveSlash, setEditorText } from '@/features/composer/lib'
import { useComposerStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { LexicalComposerEditor } from '../LexicalComposerEditor'

async function renderEditor(onSubmit: (text: string) => void = vi.fn()) {
  const editorRef = createRef<LexicalEditor>()
  render(
    <LexicalComposerEditor
      onSubmit={onSubmit}
      placeholder="Ask"
      editorRef={editorRef}
      checkAndConvertPaste={vi.fn(() => false)}
    />,
  )
  await waitFor(() => expect(editorRef.current).not.toBeNull())
  const editor = editorRef.current
  if (!editor) throw new Error('Expected Lexical editor')
  return editor
}

/** True when the editor took the key (a handler called preventDefault), so the caret did not move. */
function press(key: 'ArrowUp' | 'ArrowDown' | 'Enter') {
  return !fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message input' }), { key })
}

function textOf(editor: LexicalEditor) {
  return editor.getEditorState().read(() => $getRoot().getTextContent())
}

/** What a click or an arrow key does to the caret: it moves to `offset` in the text. */
function moveCaret(editor: LexicalEditor, offset: number) {
  act(() => {
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant()
        if ($isTextNode(text)) text.select(offset, offset)
      },
      { discrete: true },
    )
  })
}

function typeAtCaret(editor: LexicalEditor, text: string) {
  act(() => {
    editor.update(
      () => {
        const selection = $getSelection()
        if ($isRangeSelection(selection)) selection.insertText(text)
      },
      { discrete: true },
    )
  })
}

describe('composer prompt history', () => {
  beforeAll(() => {
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  beforeEach(() => {
    localStorage.clear()
    // No project open: the editor offers no file mentions.
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: null } })
    useComposerStore.setState(useComposerStore.getInitialState())
    for (const prompt of ['history one', 'history two', 'history three']) {
      useComposerStore.getState().pushHistory(prompt)
    }
  })

  // The recall leaves the caret at the end, so the second Up used to move it to the start and
  // repeat the entry before the third Up reached the one before.
  it('walks back one entry on each Up and forward on each Down while the recalled text is unedited', async () => {
    const editor = await renderEditor()

    const walk: string[] = []
    for (const key of [
      'ArrowUp',
      'ArrowUp',
      'ArrowUp',
      'ArrowDown',
      'ArrowDown',
      'ArrowDown',
    ] as const) {
      act(() => {
        press(key)
      })
      walk.push(textOf(editor))
    }

    expect(walk).toEqual([
      'history three',
      'history two',
      'history one',
      'history two',
      'history three',
      '',
    ])
  })

  it('moves the caret instead once it has left the end of a recalled multi-line entry', async () => {
    useComposerStore.getState().pushHistory('first line\nsecond line')
    const editor = await renderEditor()

    act(() => {
      press('ArrowUp')
    })
    expect(textOf(editor)).toBe('first line\nsecond line')
    act(() => {
      press('ArrowUp')
    })
    expect(textOf(editor)).toBe('history three')
    act(() => {
      press('ArrowDown')
    })
    expect(textOf(editor)).toBe('first line\nsecond line')

    moveCaret(editor, 'first line\nsecond lin'.length)
    let upHandled = true
    let downHandled = true
    act(() => {
      upHandled = press('ArrowUp')
    })
    act(() => {
      downHandled = press('ArrowDown')
    })

    expect(upHandled).toBe(false)
    expect(downHandled).toBe(false)
    expect(textOf(editor)).toBe('first line\nsecond line')
    expect(useComposerStore.getState().historyIndex).toBe(3)
  })

  it('leaves Up to the caret once the recalled text is edited, until the caret is at the start', async () => {
    const editor = await renderEditor()
    act(() => {
      press('ArrowUp')
    })
    typeAtCaret(editor, '!')

    let upHandled = true
    act(() => {
      upHandled = press('ArrowUp')
    })

    expect(upHandled).toBe(false)
    expect(textOf(editor)).toBe('history three!')

    moveCaret(editor, 0)
    act(() => {
      press('ArrowUp')
    })

    expect(textOf(editor)).toBe('history two')
  })

  // A recalled entry is plain text, so a skill mention comes back as its serialized command.
  it('recalls an entry that held a skill mention, walks past it and back, and sends it', async () => {
    const onSubmit = vi.fn((text: string) => useComposerStore.getState().pushHistory(text.trim()))
    const editor = await renderEditor(onSubmit)
    act(() => setEditorText(editor, 'Keep the prompt /cav'))
    await waitFor(() => expect(useComposerStore.getState().input).toBe('Keep the prompt /cav'))
    act(() => insertSkillReferenceAtActiveSlash('caveman', 'Caveman'))
    await waitFor(() =>
      expect(useComposerStore.getState().input).toBe('Keep the prompt /skill:caveman '),
    )
    act(() => {
      press('Enter')
    })
    act(() => setEditorText(editor, ''))

    act(() => {
      press('ArrowUp')
    })
    expect(textOf(editor)).toBe('Keep the prompt /skill:caveman')
    act(() => {
      press('ArrowUp')
    })
    expect(textOf(editor)).toBe('history three')
    act(() => {
      press('ArrowDown')
    })
    expect(textOf(editor)).toBe('Keep the prompt /skill:caveman')
    act(() => {
      press('Enter')
    })

    expect(onSubmit).toHaveBeenLastCalledWith('Keep the prompt /skill:caveman')
  })
})
