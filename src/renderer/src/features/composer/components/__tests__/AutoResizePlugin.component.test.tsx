import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin'
import { act, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  defineExtension,
  type LexicalEditor,
} from 'lexical'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutoResizePlugin } from '../plugins/AutoResizePlugin'

const observers: { callback: ResizeObserverCallback; observer: ResizeObserver }[] = []

/** The text's height, as the editor's `scrollHeight` reports it. */
const TEXT_HEIGHT = 40

/** The observer reports the editor's box: by default at the height the plugin set. */
function resize(width: number, height = TEXT_HEIGHT) {
  for (const { callback, observer } of observers) {
    callback(
      [
        fromPartial<ResizeObserverEntry>({
          contentRect: fromPartial<DOMRectReadOnly>({ width, height }),
        }),
      ],
      observer,
    )
  }
}

/** Lexical's default `onError` for an extension rethrows, which fails the test on an editor error. */
const AUTO_RESIZE_TEST_EXTENSION = defineExtension({
  name: '@openwaggle/test/auto-resize',
  namespace: 'auto-resize-test',
})

function EditorProbe({ onEditor }: { readonly onEditor: (editor: LexicalEditor) => void }) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => onEditor(editor), [editor, onEditor])
  return null
}

function renderEditor() {
  const mounted: { editor: LexicalEditor | null } = { editor: null }
  render(
    <LexicalExtensionComposer extension={AUTO_RESIZE_TEST_EXTENSION} contentEditable={null}>
      <PlainTextPlugin
        contentEditable={<ContentEditable aria-label="Message input" />}
        placeholder={null}
        ErrorBoundary={LexicalErrorBoundary}
      />
      <EditorProbe
        onEditor={(editor) => {
          mounted.editor = editor
        }}
      />
      <AutoResizePlugin />
    </LexicalExtensionComposer>,
  )
  const root = screen.getByLabelText('Message input')
  const measure = vi.fn(() => TEXT_HEIGHT)
  Object.defineProperty(root, 'scrollHeight', { configurable: true, get: measure })
  const { editor } = mounted
  if (!editor) throw new Error('The editor did not mount')
  return { editor, root, measure }
}

function write(editor: LexicalEditor, text: string) {
  act(() => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode()
        paragraph.append($createTextNode(text))
        $getRoot().clear().append(paragraph)
      },
      { discrete: true },
    )
  })
}

describe('AutoResizePlugin', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push({ callback, observer: fromPartial<ResizeObserver>(this) })
        }
        observe() {}
        disconnect() {}
      },
    )
  })

  afterEach(() => {
    observers.length = 0
    vi.unstubAllGlobals()
  })

  it('fits the editor to its text when the text changes', () => {
    const { editor, root, measure } = renderEditor()

    write(editor, 'Hello')

    expect(measure).toHaveBeenCalledTimes(1)
    expect(root.style.height).toBe('40px')
    expect(root.style.overflowY).toBe('hidden')
  })

  it('measures again when the width changes, not when only the height set here does', () => {
    const { root, measure } = renderEditor()

    resize(400)
    resize(400)
    expect(measure).toHaveBeenCalledTimes(1)

    resize(300)
    expect(measure).toHaveBeenCalledTimes(2)
    expect(root.style.height).toBe('40px')
  })

  // A short chat caps the editor in the stylesheet (`globals.css`, 16% of the chat's height).
  it('scrolls the text when the chat gets shorter than it under the stylesheet cap', () => {
    const { root, measure } = renderEditor()
    resize(400)
    const capped = TEXT_HEIGHT / 2
    root.style.maxHeight = `${String(capped)}px`

    resize(400, capped)

    expect(measure).toHaveBeenCalledTimes(1)
    expect(root.style.overflowY).toBe('auto')
  })

  // A capped height written inline held the box after the cap grew.
  it('leaves the cap to the stylesheet, so the editor grows back with the chat', () => {
    const { root, measure } = renderEditor()
    resize(400)
    root.style.maxHeight = `${String(TEXT_HEIGHT / 2)}px`
    resize(400, TEXT_HEIGHT / 2)
    expect(root.style.height).toBe(`${String(TEXT_HEIGHT)}px`)

    root.style.maxHeight = ''
    resize(400, TEXT_HEIGHT)

    expect(measure).toHaveBeenCalledTimes(1)
    expect(root.style.height).toBe(`${String(TEXT_HEIGHT)}px`)
    expect(root.style.overflowY).toBe('hidden')
  })

  it('caps a long text at 300px and scrolls it, whatever the stylesheet allows', () => {
    const { editor, root, measure } = renderEditor()
    measure.mockReturnValue(500)

    write(editor, 'A long draft')

    expect(root.style.height).toBe('300px')
    expect(root.style.overflowY).toBe('auto')
  })

  it('does not measure for an update that only moves the selection', () => {
    const { editor, measure } = renderEditor()
    write(editor, 'Hello')
    measure.mockClear()

    act(() => {
      editor.update(() => $getRoot().selectEnd(), { discrete: true })
    })

    expect(measure).not.toHaveBeenCalled()
  })
})
