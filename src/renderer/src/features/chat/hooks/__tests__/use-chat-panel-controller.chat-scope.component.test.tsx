import { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import type { ChatPanelSections } from '../../model'

const ipc = vi.hoisted(() => ({
  listSkills: vi.fn(async () => ({ skills: [] })),
  getStandardsStatus: vi.fn(async () => null),
  listExtensionContributions: vi.fn(async () => ({ contributions: [] })),
  listTurnCheckpoints: vi.fn(async () => []),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const PREVIOUS_PROJECT = '/repo/previous'
const CHAT: SessionDetail = {
  id: SessionId('chat-1'),
  title: 'Split the rent',
  projectPath: null,
  chatFolderPath: '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
}

const initialChat = useChatStore.getState()
const initialPreferences = usePreferencesStore.getState()

let useChatPanelSections: () => ChatPanelSections

afterEach(() => {
  useChatStore.setState(initialChat, true)
  usePreferencesStore.setState(initialPreferences, true)
  vi.clearAllMocks()
})

/** The projects the chat panel hands its composer, welcome screen and extension surfaces. */
function ChatPanelScope() {
  const sections = useChatPanelSections()
  const scope = {
    composer: sections.composer.projectPath,
    transcript: sections.transcript.projectPath,
    extensions: sections.extensionProjectPaths,
  }
  return <output data-testid="chat-panel-scope">{JSON.stringify(scope)}</output>
}

async function scopeWith(open: Partial<ReturnType<typeof useChatStore.getState>>) {
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, projectPath: PREVIOUS_PROJECT },
    isLoaded: true,
  })
  useChatStore.setState(open)
  await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChatPanelScope />
    </QueryClientProvider>,
  )
  const shown: unknown = JSON.parse(screen.getByTestId('chat-panel-scope').textContent ?? 'null')
  return shown
}

/*
 * The chat route clears the saved open project for a Chat in the background and only logs a failed
 * write. While it still named the project the person left, a Chat's setup dock, access mode,
 * welcome screen, slash skills and extensions read that project.
 */
describe('The chat panel in a Chat while the saved project lags (ADR 0076)', () => {
  // The controller's module graph is large and cold the first time: import it once.
  beforeAll(async () => {
    ;({ useChatPanelSections } = await import('../use-chat-panel-controller'))
  }, COLD_IMPORT_TIMEOUT_MS)

  it.each([
    [
      'a New chat draft',
      { activeSessionId: null, activeSession: null, draftSession: { projectPath: null } },
    ],
    ['an open Chat', { activeSessionId: CHAT.id, activeSession: CHAT, draftSession: null }],
  ])('gives %s no project', async (_name, open) => {
    expect(await scopeWith(open)).toEqual({ composer: null, transcript: null, extensions: [] })
    await waitFor(() => expect(ipc.listExtensionContributions).toHaveBeenCalled())
    expect(ipc.listExtensionContributions).not.toHaveBeenCalledWith(
      expect.objectContaining({ projectPaths: [PREVIOUS_PROJECT] }),
    )
    expect(ipc.listSkills).not.toHaveBeenCalled()
  })

  it('keeps a project draft on the saved project', async () => {
    const scope = await scopeWith({
      activeSessionId: null,
      activeSession: null,
      draftSession: { projectPath: PREVIOUS_PROJECT },
    })

    expect(scope).toEqual({
      composer: PREVIOUS_PROJECT,
      transcript: PREVIOUS_PROJECT,
      extensions: [PREVIOUS_PROJECT],
    })
    await waitFor(() => expect(ipc.listSkills).toHaveBeenCalledWith(PREVIOUS_PROJECT))
  })
})
