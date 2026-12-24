import type { ListedChangeRequest } from '@shared/types/git'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { $getRoot, $isDecoratorNode, UNDO_COMMAND } from 'lexical'
import { beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useComposerStore } from '../../state/composer-store'
import { $createFileMentionNode } from '../nodes/FileMentionNode'
import {
  composerEditor,
  discreteUpdate,
  editorText,
  input,
  renderComposer,
  row,
  standInForLayout,
  typeAtEnd,
} from './composer-change-request-mention.test-utils'

/*
 * `#` in a project's composer lists its open pull requests; a pick becomes a chip the agent reads
 * as the request's address, and that behaves in the editor as the `@` file chip does.
 */

const REQUESTS = vi.hoisted(() => {
  const requests: ListedChangeRequest[] = [
    {
      title: 'Fix login redirect',
      url: 'https://github.com/acme/app/pull/12',
      baseRef: 'main',
      headRef: 'fix-login',
      state: 'open',
      author: 'octocat',
    },
    {
      title: 'Speed up search',
      url: 'https://github.com/acme/app/pull/7',
      baseRef: 'main',
      headRef: 'search',
      state: 'draft',
    },
  ]
  return requests
})

const { listChangeRequests, linkChangeRequest } = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  linkChangeRequest: vi.fn(),
}))

// The `#` list loads with the Session Summary's components; the rest of the Summary is not under test.
vi.mock(
  '@/features/session-summary/components',
  () => import('@/features/change-request-links/components'),
)

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    listWagglePresets: vi.fn().mockResolvedValue([]),
    listExtensionContributions: vi.fn().mockResolvedValue({ projectPaths: [], entries: [] }),
    suggestFiles: vi.fn().mockResolvedValue([]),
    listChangeRequests,
    linkChangeRequest,
  }),
}))

standInForLayout()

beforeEach(() => {
  linkChangeRequest.mockReset()
  linkChangeRequest.mockResolvedValue({ status: 'linked', link: {} })
  useChatStore.setState({ activeSessionId: null })
  listChangeRequests.mockReset()
  listChangeRequests.mockResolvedValue({ ok: true, changeRequests: REQUESTS })
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      selectedModel: SupportedModelId('test/model'),
    },
  })
})

it('lists the open pull requests with number, title and author', async () => {
  await renderComposer()

  typeAtEnd('See #')

  expect(await row(/#12.*Fix login redirect.*octocat/)).toBeTruthy()
  expect(await row(/#7.*Speed up search/)).toBeTruthy()
  expect(listChangeRequests).toHaveBeenCalledWith('/repo')
})

it('filters by the number typed after `#` and picks with Enter', async () => {
  const { onSend } = await renderComposer()

  typeAtEnd('See #1')
  await row(/#12/)
  expect(screen.queryByRole('button', { name: /#7/ })).toBeNull()
  fireEvent.keyDown(input(), { key: 'Enter' })

  await waitFor(() => expect(editorText()).toBe('See https://github.com/acme/app/pull/12 '))
  expect(await screen.findByText('Fix login redirect')).toBeTruthy()
  expect(onSend).not.toHaveBeenCalled()
})

it('picks a request with the pointer', async () => {
  await renderComposer()

  typeAtEnd('#speed')
  fireEvent.mouseDown(await row(/#7.*Speed up search/))

  await waitFor(() => expect(editorText()).toBe('https://github.com/acme/app/pull/7 '))
})

it('says when nothing matches, and Enter then sends what is written', async () => {
  const { onSend } = await renderComposer()

  typeAtEnd('Nothing #zzz')
  expect(await screen.findByText('Nothing matches #zzz.')).toBeTruthy()
  fireEvent.keyDown(input(), { key: 'Enter' })

  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'Nothing #zzz' })),
  )
})

it('says how to connect when the host is not signed in', async () => {
  listChangeRequests.mockResolvedValue({
    ok: false,
    code: 'not-authenticated',
    message: 'GitHub is not signed in.',
  })
  await renderComposer()

  typeAtEnd('#')

  expect(await screen.findByText('Sign in to list pull requests')).toBeTruthy()
})

it('behaves in the editor as the file chip: one inline unit that undo brings back', async () => {
  await renderComposer()
  typeAtEnd('#12')
  await row(/#12/)
  fireEvent.keyDown(input(), { key: 'Enter' })
  await waitFor(() => expect(editorText()).toBe('https://github.com/acme/app/pull/12 '))
  const editor = composerEditor()

  // The caret steps over it and Backspace removes it whole because, like `FileMentionNode`, it is
  // an inline decorator: jsdom has no `Selection.modify` to drive those keys, the app does.
  const traits: { chip: unknown[]; file: unknown[] } = { chip: [], file: [] }
  discreteUpdate(editor, () => {
    const chip = $getRoot().getFirstDescendant()
    if (!$isDecoratorNode(chip)) throw new Error('the chip is not the first node')
    const fileChip = $createFileMentionNode('src/app.ts', 'app.ts')
    traits.chip = [chip.getType(), chip.isInline(), chip.isKeyboardSelectable()]
    traits.file = [fileChip.isInline(), fileChip.isKeyboardSelectable()]
  })
  expect(traits.chip).toEqual(['change-request-mention', ...traits.file])

  discreteUpdate(editor, () => $getRoot().getFirstDescendant()?.remove())
  expect(editorText()).toBe(' ')
  act(() => {
    editor.dispatchCommand(UNDO_COMMAND, undefined)
  })
  await waitFor(() => expect(editorText()).toBe('https://github.com/acme/app/pull/12 '))
})

it('sends the address, then links the request to the Session the first message made', async () => {
  const { onSend } = await renderComposer()
  // The first message makes the Session, which the window then shows.
  onSend.mockImplementation(async () => {
    useChatStore.setState({ activeSessionId: SessionId('session-1') })
  })
  typeAtEnd('Review #12')
  await row(/#12/)
  fireEvent.keyDown(input(), { key: 'Enter' })
  await waitFor(() => expect(editorText()).toContain('pull/12'))

  fireEvent.keyDown(input(), { key: 'Enter' })

  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Review https://github.com/acme/app/pull/12' }),
    ),
  )
  await waitFor(() =>
    expect(linkChangeRequest).toHaveBeenCalledWith(SessionId('session-1'), {
      url: 'https://github.com/acme/app/pull/12',
    }),
  )
})
