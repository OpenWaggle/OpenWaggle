import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adoptAttachmentPreview } from '@/shared/lib/attachment-preview-urls'
import { useUIStore } from '@/shell/ui-store'
import { POP_OUT_DRAFT_SYNC_DELAY_MS, startPopOutDraftSync } from '../lib/pop-out-draft-sync'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  IMAGE,
  IMAGE_BYTES,
  mountComposer,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * A pop-out whose syncs the main process refuses, or whose page goes while a sync is on its way,
 * loses nothing silently.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

const { showToast: realShowToast } = useUIStore.getState()

beforeEach(() => {
  resetDraftHandover()
  vi.useFakeTimers()
  useUIStore.setState({ toastMessage: null, toastData: null, showToast: realShowToast })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a pop-out whose drafts the main process refuses', () => {
  it('tells the user once, and gives what fits when it closes', async () => {
    startWindow('/repo')
    mountComposer()
    const stop = startPopOutDraftSync(SESSION, null)
    ipc.syncSessionPopOutDrafts.mockReset().mockRejectedValue(new Error('too large'))

    act(() => composer().setInput('first'))
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)
    act(() => composer().setInput('second'))
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)

    expect(useUIStore.getState().toastData).toMatchObject({ variant: 'error' })
    expect(useUIStore.getState().toastMessage).toContain('could not be saved outside this window')

    // As it closes: the full drafts are refused, then sent again without the preview bytes.
    adoptAttachmentPreview(IMAGE.id, IMAGE_BYTES, IMAGE.mimeType)
    act(() => composer().replaceAttachments([IMAGE]))
    ipc.syncSessionPopOutDrafts.mockReset().mockRejectedValueOnce(new Error('too large'))
    act(() => ipc.requested.listener?.({ sessionId: SESSION, discard: false }))
    await vi.advanceTimersByTimeAsync(0)
    await vi.runAllTimersAsync()
    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledTimes(2)
    expect(ipc.syncSessionPopOutDrafts.mock.calls[0]?.[0].handover.previews).toHaveLength(1)
    expect(ipc.syncSessionPopOutDrafts.mock.calls[1]?.[0]).toMatchObject({
      final: true,
      handover: { previews: [], drafts: [expect.objectContaining({ input: 'second' })] },
    })
    stop()
  })
})

// Once until a sync goes through, then once again if syncs fail again.
describe('the notice that a refused draft is not saved', () => {
  const typeAndSync = async (text: string) => {
    act(() => composer().setInput(text))
    await vi.advanceTimersByTimeAsync(POP_OUT_DRAFT_SYNC_DELAY_MS)
  }

  it('is shown once while syncs keep failing', async () => {
    const showToast = vi.fn()
    useUIStore.setState({ showToast })
    startWindow('/repo')
    mountComposer()
    const stop = startPopOutDraftSync(SESSION, null)
    ipc.syncSessionPopOutDrafts.mockReset().mockRejectedValue(new Error('too large'))

    for (const text of ['one', 'two', 'three']) await typeAndSync(text)

    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledTimes(3)
    expect(showToast).toHaveBeenCalledOnce()
    stop()
  })

  it('is shown again when syncs fail after one went through', async () => {
    const showToast = vi.fn()
    useUIStore.setState({ showToast })
    startWindow('/repo')
    mountComposer()
    const stop = startPopOutDraftSync(SESSION, null)
    ipc.syncSessionPopOutDrafts.mockReset().mockRejectedValueOnce(new Error('too large'))

    await typeAndSync('refused')
    await typeAndSync('taken')
    ipc.syncSessionPopOutDrafts.mockRejectedValueOnce(new Error('too large'))
    await typeAndSync('refused again')

    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledTimes(3)
    expect(showToast).toHaveBeenCalledTimes(2)
    stop()
  })
})

describe('a pop-out page that goes while a sync is on its way', () => {
  it('sends that sync at once, without the preview bytes it waited for', async () => {
    startWindow('/repo')
    mountComposer()
    const stop = startPopOutDraftSync(SESSION, null)
    adoptAttachmentPreview(IMAGE.id, IMAGE_BYTES, IMAGE.mimeType)
    ipc.syncSessionPopOutDrafts.mockClear()

    act(() => {
      composer().setInput('with an image')
      composer().replaceAttachments([IMAGE])
    })
    // The sync starts and waits for the image's bytes; the page goes before they are read.
    vi.advanceTimersByTime(POP_OUT_DRAFT_SYNC_DELAY_MS)
    window.dispatchEvent(new Event('pagehide'))

    expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalledOnce()
    expect(ipc.syncSessionPopOutDrafts.mock.calls[0]?.[0]).toMatchObject({
      final: false,
      handover: { drafts: [expect.objectContaining({ input: 'with an image' })], previews: [] },
    })
    stop()
  })
})
