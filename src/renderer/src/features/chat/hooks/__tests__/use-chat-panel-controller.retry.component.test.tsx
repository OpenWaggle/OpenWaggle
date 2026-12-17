import { MessageId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { usePendingSendStore } from '@/features/chat/state/pending-send-store'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { Button } from '@/shared/ui/Button'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import type { ChatPanelSections } from '../../model'

const ipc = vi.hoisted(() => ({
  listSkills: vi.fn(async () => ({ skills: [] })),
  getStandardsStatus: vi.fn(async () => null),
  listExtensionContributions: vi.fn(async () => ({ contributions: [] })),
  listTurnCheckpoints: vi.fn(async () => []),
  // The Run is still going while the test looks: the send never settles.
  sendMessage: vi.fn(() => new Promise<never>(() => {})),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const SESSION: SessionDetail = {
  id: SessionId('session-retry'),
  title: 'Fix the build',
  projectPath: '/repo',
  executionModel: SupportedModelId('openai/gpt-5.5'),
  messages: [
    {
      id: MessageId('failed-user'),
      role: 'user',
      parts: [{ type: 'text', text: 'Fix the build' }],
      createdAt: 1,
    },
  ],
  createdAt: 1,
  updatedAt: 1,
}

const initialChat = useChatStore.getState()
const initialPreferences = usePreferencesStore.getState()
const initialPendingSends = usePendingSendStore.getState()

let useChatPanelSections: () => ChatPanelSections

afterEach(() => {
  useChatStore.setState(initialChat, true)
  usePreferencesStore.setState(initialPreferences, true)
  usePendingSendStore.setState(initialPendingSends, true)
  vi.clearAllMocks()
})

/**
 * Stands in for the error card's Retry, which hands the transcript section the failed text. Like
 * that card, it shows only once the failed turn is in the transcript: the controller loads the
 * Session's messages in an effect, and a press before then has no user message to hold after.
 */
function RetryProbe() {
  const { transcript } = useChatPanelSections()
  // With no workspace set, the transcript's messages are the live list Retry reads its baseline from.
  if (transcript.messages.length === 0) return null
  return <Button onClick={() => void transcript.onRetryText('Fix the build')}>Retry</Button>
}

/*
 * A failed turn's Retry sent its text past the send workflow, so no send was pending and the
 * transcript never held the new turn near the top (ADR 0036). The press lands in the error row,
 * which kept the reader's place there, and the answer streamed out of sight.
 */
describe('Retry on a failed turn in the chat panel', () => {
  // The controller's module graph is large and cold the first time: import it once.
  beforeAll(async () => {
    ;({ useChatPanelSections } = await import('../use-chat-panel-controller'))
  }, COLD_IMPORT_TIMEOUT_MS)

  it('holds the retried turn near the top like a composer send', async () => {
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS, isLoaded: true })
    useChatStore.setState({
      activeSessionId: SESSION.id,
      activeSession: SESSION,
      draftSession: null,
    })
    await renderInMemoryRouter(
      <QueryClientProvider client={createRendererQueryClient()}>
        <RetryProbe />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(ipc.sendMessage).toHaveBeenCalled())
    expect(usePendingSendStore.getState().bySession.get(String(SESSION.id))).toEqual({
      afterUserMessageId: 'failed-user',
    })
  })
})
