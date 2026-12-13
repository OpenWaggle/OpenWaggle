import { describe, beforeEach, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import {
  adoptAttachmentPreview,
  attachmentPreviewImage,
  releaseAttachmentPreviewUrls,
} from '@/shared/lib/attachment-preview-urls'
import { SessionNodeId } from '@shared/types/brand'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { useSessionStore } from '@/features/sessions/state'
import { startPopOutDrafts } from '../lib'
import { POP_OUT_DRAFT_SYNC_DELAY_MS, startPopOutDraftSync } from '../lib/pop-out-draft-sync'
import { popOutWithDrafts, receiveReturnedSessionDrafts } from '../lib/session-drafts'
import { ipc } from './draft-handover-ipc.test-harness'
import {
  composer,
  IMAGE,
  IMAGE_BYTES,
  keyIn,
  mountComposer,
  OTHER,
  popOutFromMainWindow,
  previewBytes,
  RESOURCE,
  resetDraftHandover,
  SESSION,
  startWindow,
} from './draft-handover.test-harness'

/*
 * A Session's draft moves into its pop-out and back (`draft-handover.test-harness`).
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./draft-handover-ipc.test-harness')).ipc,
  ),
}))

const role = vi.hoisted(() => ({ popOut: false }))
vi.mock('@/shared/lib/window-role', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isPopOutWindow: () => role.popOut,
}))

beforeEach(() => {
  role.popOut = false
  resetDraftHandover()
})

describe('a draft moves into the pop-out and back', () => {
  it('gives every draft of the Session up in one update, and keeps none and discards nothing', async () => {
    const given = await popOutFromMainWindow()

    expect(given.drafts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          position: 'node:node-1',
          projectPath: '/repo',
          input: 'hello',
          attachments: [IMAGE, RESOURCE],
        }),
        expect.objectContaining({ position: 'branch:b2', input: 'on another branch' }),
      ]),
    )
    expect(given.drafts).toHaveLength(2)
    expect(given.previews).toEqual([
      { attachmentId: IMAGE.id, mimeType: IMAGE.mimeType, bytes: IMAGE_BYTES },
    ])
    // Nothing of the Session is left to save back or discard; another Session's draft stays.
    expect(Object.keys(composer().scopedDrafts)).toEqual([`project:/repo:session:${OTHER}:main`])
    expect(composer()).toMatchObject({ activeDraftContextKey: null, input: '', attachments: [] })
    expect(ipc.discardPreparedAttachment).not.toHaveBeenCalled()
    // The image's preview is the pop-out's now.
    expect(attachmentPreviewImage(IMAGE.id)).toBeNull()
  })

  it('takes the drafts back when the pop-out does not open', async () => {
    startWindow('/repo')
    mountComposer()
    act(() => {
      composer().setInput('hello')
      composer().replaceAttachments([IMAGE, RESOURCE])
    })

    await expect(
      act(() =>
        popOutWithDrafts(SESSION, async () => {
          throw new Error('no window')
        }),
      ),
    ).rejects.toThrow('no window')

    expect(composer()).toMatchObject({
      activeDraftContextKey: keyIn('/repo'),
      input: 'hello',
      attachments: [IMAGE, RESOURCE],
    })
    expect(ipc.discardPreparedAttachment).not.toHaveBeenCalled()
  })

  it('opens in the pop-out with the draft, follows its edits, and gives it back as it closes', async () => {
    const given = await popOutFromMainWindow()

    // The pop-out's page starts and reads the drafts before its composer mounts.
    startWindow('/repo')
    ipc.readSessionPopOutDrafts.mockResolvedValue(given)
    // The page's one start; its sync runs for the rest of this file.
    await startPopOutDrafts(SESSION)
    mountComposer()
    expect(composer()).toMatchObject({ input: 'hello', attachments: [IMAGE, RESOURCE] })
    expect(await previewBytes(IMAGE.id)).toEqual(IMAGE_BYTES)

    // It sends what changes, without the image bytes the main process already has.
    act(() => composer().setInput('hello from the pop-out'))
    await vi.waitFor(() => expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalled(), {
      timeout: POP_OUT_DRAFT_SYNC_DELAY_MS * 8,
    })
    const change = ipc.syncSessionPopOutDrafts.mock.calls.at(-1)?.[0]
    expect(change).toMatchObject({ sessionId: SESSION, final: false, handover: { previews: [] } })
    expect(change?.handover.drafts).toEqual(
      expect.arrayContaining([expect.objectContaining({ input: 'hello from the pop-out' })]),
    )

    // It closes: asked once more, it answers with everything, final.
    ipc.syncSessionPopOutDrafts.mockClear()
    act(() => ipc.requested.listener?.({ sessionId: SESSION, discard: false }))
    await vi.waitFor(() => expect(ipc.syncSessionPopOutDrafts).toHaveBeenCalled())
    const last = ipc.syncSessionPopOutDrafts.mock.calls[0]?.[0]
    expect(last?.final).toBe(true)
    if (last === undefined) throw new Error('No final drafts')

    // The main window takes them back; the main process kept the image bytes from the first sync.
    startWindow('/repo')
    releaseAttachmentPreviewUrls([IMAGE])
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: { ...last.handover, previews: given.previews } },
    ])
    await act(() => receiveReturnedSessionDrafts())
    mountComposer()

    expect(composer()).toMatchObject({
      activeDraftContextKey: keyIn('/repo'),
      input: 'hello from the pop-out',
      attachments: [IMAGE, RESOURCE],
    })
    expect(composer().scopedDrafts[`project:/repo:session:${SESSION}:branch:b2`]?.input).toBe(
      'on another branch',
    )
    expect(await previewBytes(IMAGE.id)).toEqual(IMAGE_BYTES)
    expect(ipc.discardPreparedAttachment).not.toHaveBeenCalled()
  })

  // Part 1 item 7: drafts cross for the Session, filed under the key the receiving window builds.
  it('files the drafts under the project the receiving window knows, after "Move to project…"', async () => {
    const given = await popOutFromMainWindow()

    // Moved while popped out: the main window now knows the Session in another project.
    startWindow('/moved')
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      { sessionId: SESSION, returnId: 1, handover: given },
    ])
    await act(() => receiveReturnedSessionDrafts())
    mountComposer()

    expect(composer()).toMatchObject({
      activeDraftContextKey: keyIn('/moved'),
      input: 'hello',
      attachments: [IMAGE, RESOURCE],
    })
    expect(Object.keys(composer().scopedDrafts).some((key) => key.includes('/repo'))).toBe(false)
  })

  // A second Pop out while the first awaits its preview bytes.
  it('hands the drafts over once when Pop out is pressed twice', async () => {
    startWindow('/repo')
    mountComposer()
    adoptAttachmentPreview(IMAGE.id, IMAGE_BYTES, IMAGE.mimeType)
    act(() => {
      composer().setInput('hello')
      composer().replaceAttachments([IMAGE])
    })
    const sent: (SessionDraftHandover | undefined)[] = []
    const open = async (drafts: SessionDraftHandover | undefined) => {
      sent.push(drafts)
      return null
    }

    await act(() => Promise.all([popOutWithDrafts(SESSION, open), popOutWithDrafts(SESSION, open)]))

    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatchObject({ drafts: [{ input: 'hello', attachments: [IMAGE] }] })
    expect(sent[1]).toBeUndefined()
  })

  // A draft branch's key needs the window's draft branch.
  it('opens the pop-out on the draft branch the main window was on, with its draft', async () => {
    startWindow('/repo')
    const draftKey = `project:/repo:session:${SESSION}:draft:node-0`
    useSessionStore.setState({
      draftBranch: { sessionId: SESSION, sourceNodeId: SessionNodeId('node-0') },
    })
    const shown = mountComposer()
    expect(composer().activeDraftContextKey).toBe(draftKey)
    act(() => composer().setInput('on the draft branch'))
    let given: SessionDraftHandover | undefined
    await act(() =>
      popOutWithDrafts(SESSION, async (drafts) => {
        given = drafts
        return null
      }),
    )
    shown.unmount()
    expect(given).toMatchObject({
      drafts: [{ position: 'draft:node-0', input: 'on the draft branch' }],
      draftBranchSourceNodeId: 'node-0',
    })

    // The pop-out's page starts with its own stores and files the drafts before its composer mounts.
    startWindow('/repo')
    role.popOut = true
    // This page's one start already ran earlier in the file, so the sync starts by itself here.
    const stop = startPopOutDraftSync(SESSION, given ?? null)
    mountComposer()
    stop()

    expect(useSessionStore.getState().draftBranch).toEqual({
      sessionId: SESSION,
      sourceNodeId: SessionNodeId('node-0'),
    })
    expect(composer()).toMatchObject({
      activeDraftContextKey: draftKey,
      input: 'on the draft branch',
    })
  })

  it('leaves the main window off a draft branch it receives drafts of', async () => {
    startWindow('/repo')
    ipc.takeReturnedSessionDrafts.mockResolvedValue([
      {
        sessionId: SESSION,
        returnId: 1,
        handover: {
          drafts: [],
          editedPending: false,
          previews: [],
          draftBranchSourceNodeId: 'node-0',
        },
      },
    ])

    await act(() => receiveReturnedSessionDrafts())

    expect(useSessionStore.getState().draftBranch).toBeNull()
  })
})
