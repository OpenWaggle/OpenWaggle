import type { AgentSendPayload } from '@shared/types/agent'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  getNearestEditorFromDOMNode,
  type LexicalEditor,
  SKIP_SCROLL_INTO_VIEW_TAG,
} from 'lexical'
import { afterAll, beforeAll, expect, type Mock, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { Composer } from '../Composer'

/*
 * Drives the composer's editor for the `#` list's tests: jsdom sends Lexical no input, so text is
 * typed through editor updates, and the caret's box is a stand-in.
 */

export function input() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

export function composerEditor() {
  const editor = getNearestEditorFromDOMNode(input())
  if (!editor) throw new Error('no composer editor')
  return editor
}

export function discreteUpdate(editor: LexicalEditor, update: () => void) {
  act(() => {
    input().focus()
    editor.update(update, { discrete: true, tag: SKIP_SCROLL_INTO_VIEW_TAG })
  })
}

/** Types `text` at the composer's caret, as a key press does: jsdom sends Lexical no input. */
export function typeAtEnd(text: string) {
  discreteUpdate(composerEditor(), () => {
    $getRoot().selectEnd()
    const selection = $getSelection()
    if (!$isRangeSelection(selection)) throw new Error('no caret in the composer')
    selection.insertText(text)
  })
}

export function editorText() {
  return composerEditor()
    .getEditorState()
    .read(() => $getRoot().getTextContent())
}

/** The composer's send, as a test drives and reads it. */
type SendMock = Mock<(payload: AgentSendPayload) => Promise<void> | void>

export async function renderComposer() {
  const onSend: SendMock = vi.fn()
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Composer onSend={onSend} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />
    </QueryClientProvider>,
  )
  await waitFor(() => expect(getNearestEditorFromDOMNode(input())).not.toBeNull())
  const rendered: { readonly onSend: SendMock } = { onSend }
  return rendered
}

export function row(name: RegExp) {
  return screen.findByRole('button', { name })
}

const jsdomAsFound: [object, string, PropertyDescriptor | undefined][] = []

function setForThisFile(prototype: object, key: string, value: unknown) {
  jsdomAsFound.push([prototype, key, Object.getOwnPropertyDescriptor(prototype, key)])
  Object.defineProperty(prototype, key, { configurable: true, writable: true, value })
}

/** Gives jsdom the caret box and scrolling the list needs, for the file that calls it. */
export function standInForLayout() {
  beforeAll(() => {
    setForThisFile(Range.prototype, 'getBoundingClientRect', () => new DOMRect())
    setForThisFile(Element.prototype, 'scrollIntoView', () => undefined)
  })

  afterAll(() => {
    for (const [prototype, key, descriptor] of jsdomAsFound.splice(0)) {
      if (descriptor) Object.defineProperty(prototype, key, descriptor)
      else Reflect.deleteProperty(prototype, key)
    }
  })
}
