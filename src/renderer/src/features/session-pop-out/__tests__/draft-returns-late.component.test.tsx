import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { receiveReturnedSessionDrafts } from '../lib/session-drafts'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  IMAGE,
  keyIn,
  mountComposer,
  popOutFromMainWindow,
  RESOURCE,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * Returned drafts filed where the main window already shows text are joined to it, never put in its
 * place.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

beforeEach(resetDraftHandover)

describe('returned drafts filed where text is already shown', () => {
  it('joins a deleted Session’s drafts to what is being typed in New session', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, projectPath: '/repo' },
    }))
    // The main window is on the home screen, typing a new prompt; nothing was saved for the key.
    const newSession = 'project:/repo:new-session'
    act(() => {
      composer().switchScopedDraftContext(newSession)
      composer().setInput('typing a new prompt')
    })
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given, sessionRemoved: true },
    ])

    await act(() => receiveReturnedSessionDrafts())

    expect(composer().activeDraftContextKey).toBe(newSession)
    expect(composer().input.startsWith('typing a new prompt\n\n')).toBe(true)
    expect(composer().input).toContain('hello')
    expect(composer().attachments).toEqual([IMAGE, RESOURCE])
  })

  it('joins drafts filed late to what the user typed in that Session since', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    mountComposer()
    act(() => composer().setInput('typed after Return'))
    expect(composer().activeDraftContextKey).toBe(keyIn('/repo'))
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given },
    ])

    await act(() => receiveReturnedSessionDrafts())

    expect(composer().input).toBe('typed after Return\n\nhello')
    expect(composer().attachments).toEqual([IMAGE, RESOURCE])
  })
})
