import type { FileSuggestion } from '@shared/types/composer'
import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  getNearestEditorFromDOMNode,
  SKIP_SCROLL_INTO_VIEW_TAG,
} from 'lexical'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

/*
 * Typing `@` opens the file list; the user did not open it with a press. So a press elsewhere
 * closes it and still does what it is for, in one press, as on main: Send sends, and a press in the
 * editor reaches the editor, which places the caret. A menu the user opened takes the press instead
 * (`useClickOutside`).
 */

const FILE = vi.hoisted(() => {
  const file: FileSuggestion = { path: 'src/app.ts', basename: 'app.ts', isDirectory: false }
  return file
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    listWagglePresets: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    suggestFiles: vi.fn().mockResolvedValue([FILE]),
  }),
}))
function input() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

/** Types `text` at the composer's caret, as a key press does: jsdom sends Lexical no input. */
function typeAtEnd(text: string) {
  const editor = getNearestEditorFromDOMNode(input())
  if (!editor) throw new Error('no composer editor')
  act(() => {
    input().focus()
    editor.update(
      () => {
        $getRoot().selectEnd()
        const selection = $getSelection()
        if (!$isRangeSelection(selection)) throw new Error('no caret in the composer')
        selection.insertText(text)
      },
      { discrete: true, tag: SKIP_SCROLL_INTO_VIEW_TAG },
    )
  })
}

/**
 * A mouse press as the browser sends it. True when the page let the press's `mousedown` act: a
 * cancelled `mousedown` in the editor places no caret.
 */
function press(target: HTMLElement) {
  fireEvent.pointerDown(target)
  const acted = fireEvent.mouseDown(target)
  fireEvent.pointerUp(target)
  fireEvent.mouseUp(target)
  fireEvent.click(target, { detail: 1 })
  return acted
}

async function renderWithMentionList() {
  const onSend = vi.fn()
  // In a real router, as in the app: the composer's slash commands navigate.
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Composer onSend={onSend} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />
    </QueryClientProvider>,
  )
  await waitFor(() => expect(getNearestEditorFromDOMNode(input())).not.toBeNull())
  typeAtEnd('Look at @ap')
  await screen.findByRole('button', { name: /app\.ts/ })
  return { onSend }
}

/**
 * What jsdom lacks and the editor and the list call, as this file found them: a reused worker keeps
 * jsdom's prototypes for the files it runs next, so they are put back after.
 */
const jsdomAsFound: [object, string, PropertyDescriptor | undefined][] = []

function setForThisFile(prototype: object, key: string, value: unknown) {
  jsdomAsFound.push([prototype, key, Object.getOwnPropertyDescriptor(prototype, key)])
  Object.defineProperty(prototype, key, { configurable: true, writable: true, value })
}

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

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      selectedModel: SupportedModelId('test/model'),
    },
  })
})

it('sends on the first press of Send while the file list is open', async () => {
  const { onSend } = await renderWithMentionList()

  press(screen.getByRole('button', { name: 'Send message' }))

  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'Look at @ap' })),
  )
  expect(screen.queryByRole('button', { name: /app\.ts/ })).toBeNull()
})

it('lets the first press in the editor place the caret while the file list is open', async () => {
  await renderWithMentionList()

  expect(press(input())).toBe(true)

  await waitFor(() => expect(screen.queryByRole('button', { name: /app\.ts/ })).toBeNull())
})
