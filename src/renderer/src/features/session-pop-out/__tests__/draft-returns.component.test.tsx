import type { SessionSummary } from '@shared/types/session'
import { fromPartial } from '@total-typescript/shoehorn'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { attachmentPreviewImage } from '@/shared/lib/attachment-preview-urls'
import { useMainWindowSessionPopOut } from '../hooks/useSessionPopOutGuards'
import { startPopOutDraftSync } from '../lib/pop-out-draft-sync'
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
  workspace,
} from './draft-handover.test-harness'

/*
 * Drafts that do not go back as they came (`draft-handover.test-harness`): dropped with an archived
 * or deleted Session, filed in a main window that starts cold, or taken when the main process says
 * a pop-out gave them back.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

beforeEach(resetDraftHandover)

describe('drafts that do not go back as they came', () => {
  // The user archived or deleted the popped-out Session; nothing goes back.
  it('drops the drafts, attachments included, when its Session was archived or deleted', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    const stop = startPopOutDraftSync(SESSION, given)
    mountComposer()
    expect(composer()).toMatchObject({ input: 'hello', attachments: [IMAGE, RESOURCE] })

    ipc.syncSessionPopOutDrafts.mockClear()
    act(() => ipc.requested.listener?.({ sessionId: SESSION, discard: true }))
    await vi.waitFor(() => expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalled())
    stop()

    expect(ipc.syncSessionPopOutDrafts.mock.calls[0]?.[0]).toMatchObject({
      sessionId: SESSION,
      final: true,
      handover: { drafts: [] },
    })
    expect(composer()).toMatchObject({ input: '', attachments: [] })
    expect(Object.keys(composer().scopedDrafts).some((key) => key.includes(SESSION))).toBe(false)
    // Each attachment is a copy the Session Host prepared, and the image had its preview here too.
    expect(ipc.discardPreparedAttachment.mock.calls).toEqual([[IMAGE], [RESOURCE]])
    expect(attachmentPreviewImage(IMAGE.id)).toBeNull()
  })

  // A main window that starts cold does not know the Session yet.
  it('files drafts for a Session this window does not know yet under the project it is in now', async () => {
    const given = await popOutFromMainWindow()
    useComposerStore.setState(useComposerStore.getInitialState(), true)
    useSessionStore.setState({ activeWorkspace: null, sessions: [] })
    ipc.listSessionsByIds.mockResolvedValue([
      fromPartial<SessionSummary>({ id: SESSION, projectPath: '/moved' }),
    ])
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given },
    ])

    await act(() => receiveReturnedSessionDrafts())

    expect(ipc.listSessionsByIds).toHaveBeenCalledExactlyOnceWith([SESSION])
    useSessionStore.setState({ activeWorkspace: workspace('/moved') })
    mountComposer()
    expect(composer()).toMatchObject({ activeDraftContextKey: keyIn('/moved'), input: 'hello' })
  })

  // The main window takes drafts back whenever the main process says so.
  it('takes the drafts back when the main process says a pop-out gave them back', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    renderHook(() => useMainWindowSessionPopOut())
    await vi.waitFor(() => expect(ipc.takeReturnedSessionDrafts).toHaveBeenCalledOnce())

    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given },
    ])
    act(() => ipc.returned.listener?.())
    await vi.waitFor(() =>
      expect(composer().scopedDrafts[keyIn('/repo')]).toMatchObject({ input: 'hello' }),
    )
    mountComposer()

    // Read once with nothing, then read and name what it filed.
    expect(ipc.takeReturnedSessionDrafts).toHaveBeenCalledTimes(3)
    expect(composer()).toMatchObject({ activeDraftContextKey: keyIn('/repo'), input: 'hello' })
  })

  // Decision 20: as the main window carries a removed Session's draft.
  it('carries the drafts of a Session deleted elsewhere to New session, and files none under it', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, projectPath: '/repo' },
    }))
    const newSession = 'project:/repo:new-session'
    composer().saveScopedDraft(newSession, { input: 'already here', attachments: [] })
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given, sessionRemoved: true },
    ])

    await act(() => receiveReturnedSessionDrafts())

    const carried = composer().scopedDrafts[newSession]
    expect(carried?.attachments).toEqual([IMAGE, RESOURCE])
    expect(carried?.input.split('\n\n').toSorted()).toEqual([
      'already here',
      'hello',
      'on another branch',
    ])
    expect(carried?.input.startsWith('already here')).toBe(true)
    expect(Object.keys(composer().scopedDrafts).some((key) => key.includes(SESSION))).toBe(false)
    expect(attachmentPreviewImage(IMAGE.id)).not.toBeNull()
  })

  // The drafts were carried in one update and the return recorded in another, so a failure between
  // the two carried the text again on the retry.
  it('carries a removed Session\u2019s drafts once when showing them fails and the filing is retried', async () => {
    const given = await popOutFromMainWindow()
    startWindow('/repo')
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, projectPath: '/repo' },
    }))
    const newSession = 'project:/repo:new-session'
    composer().switchScopedDraftContext(newSession)
    // Shown in part: the text is in the composer when its attachments fail.
    const replaceAttachments = vi
      .spyOn(composer(), 'replaceAttachments')
      .mockImplementationOnce(() => {
        throw new Error('The composer is not ready')
      })
    useComposerStore.setState({ replaceAttachments })
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given, sessionRemoved: true },
    ])

    await act(() => receiveReturnedSessionDrafts())
    await act(() => receiveReturnedSessionDrafts())

    const carried = composer().scopedDrafts[newSession]?.input ?? ''
    expect(carried.split('hello')).toHaveLength(2)
  })

  // A reload must not lose what was typed in the last moments.
  it('sends what changed at once when the pop-out page goes', async () => {
    startWindow('/repo')
    const stop = startPopOutDraftSync(SESSION, null)
    mountComposer()
    ipc.syncSessionPopOutDrafts.mockClear()

    act(() => composer().setInput('typed just now'))
    window.dispatchEvent(new Event('pagehide'))

    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledOnce()
    expect(ipc.syncSessionPopOutDrafts.mock.calls[0]?.[0]).toMatchObject({
      sessionId: SESSION,
      final: false,
      handover: { drafts: [expect.objectContaining({ input: 'typed just now' })], previews: [] },
    })
    stop()
  })
})
