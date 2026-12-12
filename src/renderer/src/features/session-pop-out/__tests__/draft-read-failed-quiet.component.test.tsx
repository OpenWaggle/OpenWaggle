import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { useUIStore } from '@/shell/ui-store'
import { tellWhenTypedWhileUnsaved } from '../lib/pop-out-draft-sync'
import { startPopOutDrafts } from '../lib/pop-out-drafts-start'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  IMAGE,
  mountComposer,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * While the pop-out cannot read its drafts, the notice that typing is not saved waits for typing;
 * the composer mounting, or another change to its store, is not typing. A file of its own: the
 * page's one start stays.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

beforeEach(() => {
  resetDraftHandover()
  vi.useFakeTimers()
  useUIStore.setState({ toastMessage: null, toastData: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a pop-out that cannot read its drafts', () => {
  it('says nothing until the user types, then tells them', async () => {
    startWindow('/repo')
    ipc.readSessionPopOutDrafts.mockRejectedValue(new Error('main process busy'))

    await startPopOutDrafts(SESSION)
    mountComposer()
    act(() => useComposerStore.setState({ historyIndex: 3 }))
    expect(useUIStore.getState().toastMessage).toBeNull()

    act(() => composer().setInput('typed while unsaved'))
    expect(useUIStore.getState().toastMessage).toContain('could not be saved outside this window')
  })
})

// The watch itself, without the page's start: an attachment is typing too.
describe('the watch for typing while drafts are not saved', () => {
  it('tells the user when they attach a file', () => {
    startWindow('/repo')
    mountComposer()
    const stop = tellWhenTypedWhileUnsaved()

    act(() => composer().replaceAttachments([IMAGE]))

    expect(useUIStore.getState().toastMessage).toContain('could not be saved outside this window')
    stop()
  })
})
