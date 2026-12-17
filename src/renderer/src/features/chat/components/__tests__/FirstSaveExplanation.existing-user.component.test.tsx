import { SAVE_NOTE_TOOL_NAME } from '@shared/constants/memory'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const mocks = vi.hoisted(() => ({
  state: vi.fn(async () => 'applied' as const),
  updateSettings: vi.fn(async () => ({ ok: true as const })),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/shared/lib/ipc', () => ({
  api: { getSessionNoteChangeState: mocks.state, updateSettings: mocks.updateSettings },
}))

import { ToolCallRouter } from '../ToolCallRouter'

// Its own file: the first row to claim the explanation keeps the claim for the window's life.
it('explains the first save to an existing user who turned Memory on, as to a new user', async () => {
  usePreferencesStore.setState({
    isLoaded: true,
    settings: {
      ...DEFAULT_SETTINGS,
      // What Turn on in the dialog after the update saves (#622 decision 17).
      memoryExistingUserSetup: 'answered',
      memoryInChats: true,
      memoryPersonalNotesInProjects: false,
      memoryFirstSaveExplanation: null,
    },
  })
  renderWithQueryClient(
    <ToolCallRouter
      part={{
        type: 'tool-call',
        id: 'tc-first',
        name: SAVE_NOTE_TOOL_NAME,
        arguments: '{}',
        state: 'input-complete',
      }}
      toolResults={
        new Map([
          [
            'tc-first',
            {
              content: {
                content: [{ type: 'text', text: 'ok' }],
                details: {
                  kind: 'saved',
                  scope: 'personal',
                  noteId: 'n_es',
                  text: 'Answers in Spanish',
                  load: 'always',
                },
              },
              state: 'output-available',
            },
          ],
        ])
      }
      sessionId={SessionId('chat-current')}
      isStreaming={false}
    />,
  )

  await waitFor(() =>
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      memoryFirstSaveExplanation: { toolCallId: 'tc-first', dismissed: false },
    }),
  )
  expect(await screen.findByText('The agent can now keep notes')).toBeInTheDocument()
})
