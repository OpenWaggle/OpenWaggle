import { SupportedModelId } from '@shared/types/brand'
import type { ChangeRequestListResult } from '@shared/types/git'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { $getRoot, $isTextNode } from 'lexical'
import { beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useComposerStore } from '../../state/composer-store'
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
 * `#` reads the host's list only once the person typed something after it or it stayed open a
 * moment, and Enter waits for a list still loading instead of sending a half-typed `#12`.
 */

const { listChangeRequests } = vi.hoisted(() => ({ listChangeRequests: vi.fn() }))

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
  }),
}))

const LISTED: ChangeRequestListResult = {
  ok: true,
  changeRequests: [
    {
      title: 'Fix login redirect',
      url: 'https://github.com/acme/app/pull/12',
      baseRef: 'main',
      headRef: 'fix-login',
      state: 'open',
    },
  ],
}

/** A host's list that answers when the test says. */
function slowList() {
  let answer!: (result: ChangeRequestListResult) => void
  listChangeRequests.mockReturnValue(
    new Promise<ChangeRequestListResult>((resolve) => {
      answer = resolve
    }),
  )
  return (result: ChangeRequestListResult) => answer(result)
}

const finding = () => screen.findByText('Finding open pull requests…', {}, { timeout: 3000 })

standInForLayout()

beforeEach(() => {
  useChatStore.setState({ activeSessionId: null })
  listChangeRequests.mockReset().mockResolvedValue(LISTED)
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      selectedModel: SupportedModelId('test/model'),
    },
  })
})

it('reads nothing for a heading’s `#`, and reads a bare `#` once it stays open', async () => {
  await renderComposer()

  typeAtEnd('#')
  await finding()
  // Not yet: a bare `#` waits 300 ms for a query.
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(listChangeRequests).not.toHaveBeenCalled()
  typeAtEnd(' Heading')
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(listChangeRequests).not.toHaveBeenCalled()

  typeAtEnd('\n#')
  await waitFor(() => expect(listChangeRequests).toHaveBeenCalledOnce(), { timeout: 1000 })
})

it('holds Enter while the list loads, then picks the first match', async () => {
  const answer = slowList()
  const { onSend } = await renderComposer()
  typeAtEnd('See #12')
  await finding()

  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(onSend).not.toHaveBeenCalled()
  answer(LISTED)

  await waitFor(() => expect(editorText()).toBe('See https://github.com/acme/app/pull/12 '))
  expect(onSend).not.toHaveBeenCalled()
})

it('holds Enter while the list loads, then sends when nothing matches', async () => {
  const answer = slowList()
  const { onSend } = await renderComposer()
  typeAtEnd('Nothing #zzz')
  await finding()

  fireEvent.keyDown(input(), { key: 'Enter' })
  expect(onSend).not.toHaveBeenCalled()
  answer(LISTED)

  await waitFor(() =>
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'Nothing #zzz' })),
  )
})

/** A Backspace at the end of the composer's text, caret after it. */
function backspace() {
  discreteUpdate(composerEditor(), () => {
    const last = $getRoot().getLastDescendant()
    if (!$isTextNode(last)) throw new Error('no text in the composer')
    last.spliceText(last.getTextContentSize() - 1, 1, '', true)
  })
}

it('forgets a held Enter once the query changes, so a Backspace back to it does nothing', async () => {
  const answer = slowList()
  const { onSend } = await renderComposer()
  typeAtEnd('See #12')
  await finding()

  fireEvent.keyDown(input(), { key: 'Enter' })
  typeAtEnd('3')
  answer(LISTED)
  await waitFor(() => expect(screen.queryByText('Finding open pull requests…')).toBeNull())
  backspace()

  // The list is open on `#12` again, and the Enter pressed on it earlier picks nothing.
  await row(/Fix login redirect/u)
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(editorText()).toBe('See #12')
  expect(onSend).not.toHaveBeenCalled()
})

it('sends on Enter at once when the host is not signed in', async () => {
  listChangeRequests.mockResolvedValue({
    ok: false,
    code: 'not-authenticated',
    message: 'GitHub is not signed in.',
  })
  const { onSend } = await renderComposer()
  typeAtEnd('See #12')
  await screen.findByText('Sign in to list pull requests', {}, { timeout: 3000 })

  fireEvent.keyDown(input(), { key: 'Enter' })

  expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'See #12' }))
})
