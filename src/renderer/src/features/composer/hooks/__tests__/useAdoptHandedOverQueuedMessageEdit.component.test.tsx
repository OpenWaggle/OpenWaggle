import { SessionId } from '@shared/types/brand'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { heldEdit, type SessionFollowUpQueueSnapshot } from '@/features/chat/hooks'
import { handOverSessionDrafts, receiveSessionDrafts } from '@/features/session-pop-out/lib'
import { useComposerStore } from '../../state/composer-store'
import {
  isHoldAbandoned,
  queuedMessageEditStashKey,
  useQueuedMessageEditStore,
} from '../../state/queued-message-edit-store'
import { useAdoptHandedOverQueuedMessageEdit } from '../useAdoptHandedOverQueuedMessageEdit'
import { useQueuedMessageEdit } from '../useQueuedMessageEdit'

/*
 * An open Follow-up edit moves with the Session's drafts. The giving window forgets it without
 * releasing its hold; the main process moves the hold's lease with the window
 * (`moveFollowUpEditHolds`); the receiving window adopts it before it opens the edit.
 */
const queue = vi.hoisted(() => {
  const mock: {
    snapshot: SessionFollowUpQueueSnapshot
    /** The queue read fails, and this window has never read it. */
    refreshFails: boolean
    beginEdit: ReturnType<typeof vi.fn>
    cancelEdit: ReturnType<typeof vi.fn>
    saveEdit: ReturnType<typeof vi.fn>
    adoptEdit: ReturnType<typeof vi.fn>
  } = {
    snapshot: { state: 'running', revision: 1, activeRunId: null, items: [], waitingOnEdit: false },
    refreshFails: false,
    beginEdit: vi.fn(),
    cancelEdit: vi.fn(),
    saveEdit: vi.fn(),
    adoptEdit: vi.fn(async () => true),
  }
  return mock
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    discardPreparedAttachment: vi.fn(),
  }),
}))
vi.mock('@/features/chat/hooks/useSessionFollowUpQueue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionFollowUpQueue: () => ({
    snapshot: queue.snapshot,
    beginEdit: queue.beginEdit,
    cancelEdit: queue.cancelEdit,
    saveEdit: queue.saveEdit,
    adoptEdit: queue.adoptEdit,
    refresh: () =>
      queue.refreshFails ? Promise.reject(new Error('no queue')) : Promise.resolve(queue.snapshot),
    resumeEdit: (followUpId: string) =>
      queue.refreshFails ? null : heldEdit(queue.snapshot, followUpId),
  }),
}))

const SESSION = SessionId('popped-out')
const KEY = `project:/repo:session:${SESSION}:main`
const QUEUED = {
  id: 'follow-up-1',
  text: 'queued text',
  attachmentCount: 0,
  createdAt: 1,
  deliveryState: 'pending' as const,
  attachments: [],
  editable: true,
}
const HELD = {
  ...QUEUED,
  editHold: {
    holdId: 'hold-1',
    baseQueueRevision: 7,
    heldByCurrentUser: true,
    acquiredAt: 1,
    leaseExpiresAt: 30_000,
  },
}

function composer() {
  return useComposerStore.getState()
}

/** The giving window: the person is editing the queued message over their own draft. */
async function giveAnOpenEdit() {
  composer().switchScopedDraftContext(KEY)
  composer().setInput('my draft')
  const hook = renderHook(() => useQueuedMessageEdit(SESSION, vi.fn()))
  queue.beginEdit.mockResolvedValueOnce({
    followUpId: QUEUED.id,
    holdId: 'hold-1',
    queueRevision: 7,
    leaseExpiresAt: 30_000,
    item: QUEUED,
  })
  await act(() => hook.result.current.begin(QUEUED.id))
  act(() => composer().setInput('edited text'))
  hook.unmount()
  return handOverSessionDrafts(SESSION).handover
}

/** The receiving window starts with nothing and files what it was given. */
function receive(handover: ReturnType<typeof handOverSessionDrafts>['handover']) {
  useComposerStore.setState(useComposerStore.getInitialState(), true)
  useQueuedMessageEditStore.setState({ edits: {} })
  receiveSessionDrafts(SESSION, handover)
  // Its composer mounts on the Session.
  act(() => {
    composer().switchScopedDraftContext(KEY)
  })
}

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState(), true)
  useQueuedMessageEditStore.setState({ edits: {} })
  queue.snapshot = { ...queue.snapshot, items: [] }
  queue.refreshFails = false
  queue.beginEdit.mockReset()
  queue.cancelEdit.mockReset()
  queue.adoptEdit.mockReset().mockResolvedValue(true)
})

describe('an open Follow-up edit moves with the drafts', () => {
  it('is given up without releasing its hold, with the edit and the draft it set aside', async () => {
    const handover = await giveAnOpenEdit()

    expect(handover.followUpEdit).toEqual({
      followUpId: QUEUED.id,
      holdId: 'hold-1',
      position: 'main',
      hostReferencedAttachmentIds: [],
    })
    expect(handover.drafts.map(({ position, input }) => ({ position, input }))).toEqual(
      expect.arrayContaining([
        { position: 'main', input: 'edited text' },
        { position: 'stash', input: 'my draft' },
      ]),
    )
    expect(useQueuedMessageEditStore.getState().edits).toEqual({})
    expect(queue.cancelEdit).not.toHaveBeenCalled()
    // This window's composer will not take the hold up again as an orphan.
    expect(isHoldAbandoned('hold-1')).toBe(true)
    expect(composer().scopedDrafts[queuedMessageEditStashKey(String(SESSION))]).toBeUndefined()
  })

  it('is adopted by the window that receives it, which then edits the same message', async () => {
    const handover = await giveAnOpenEdit()
    queue.snapshot = { ...queue.snapshot, items: [HELD] }

    receive(handover)
    expect(isHoldAbandoned('hold-1')).toBe(false)
    expect(composer().input).toBe('edited text')
    renderHook(() => useAdoptHandedOverQueuedMessageEdit(SESSION))

    await vi.waitFor(() =>
      expect(useQueuedMessageEditStore.getState().edits[String(SESSION)]).toMatchObject({
        phase: 'editing',
        followUpId: QUEUED.id,
        contextKey: KEY,
        based: { holdId: 'hold-1' },
      }),
    )
    expect(queue.adoptEdit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ followUpId: QUEUED.id, holdId: 'hold-1' }),
    )
    expect(composer().scopedDrafts[queuedMessageEditStashKey(String(SESSION))]?.input).toBe(
      'my draft',
    )
  })

  // What was written is kept, as an edit that can no longer be saved keeps it.
  it('keeps the edited text and the set-aside draft as the draft when the hold ended on the way', async () => {
    const handover = await giveAnOpenEdit()
    // Saved, cancelled or expired meanwhile: the queue no longer shows it held.
    queue.snapshot = { ...queue.snapshot, items: [QUEUED] }
    queue.cancelEdit.mockResolvedValue(undefined)

    receive(handover)
    renderHook(() => useAdoptHandedOverQueuedMessageEdit(SESSION))

    await vi.waitFor(() => expect(useQueuedMessageEditStore.getState().edits).toEqual({}))
    expect(queue.adoptEdit).not.toHaveBeenCalled()
    expect(composer().input).toBe('edited text\n\nmy draft')
    expect(composer().scopedDrafts[queuedMessageEditStashKey(String(SESSION))]).toBeUndefined()
    // A hold the main process parked and nobody adopts would keep the queue waiting.
    await vi.waitFor(() =>
      expect(queue.cancelEdit).toHaveBeenCalledExactlyOnceWith({
        followUpId: QUEUED.id,
        holdId: 'hold-1',
      }),
    )
  })

  it('keeps the edited text when the queue cannot be read', async () => {
    const handover = await giveAnOpenEdit()
    queue.snapshot = { ...queue.snapshot, items: [HELD] }
    queue.refreshFails = true
    queue.cancelEdit.mockResolvedValue(undefined)

    receive(handover)
    renderHook(() => useAdoptHandedOverQueuedMessageEdit(SESSION))

    await vi.waitFor(() => expect(queue.cancelEdit).toHaveBeenCalled())
    expect(composer().input).toBe('edited text\n\nmy draft')
  })

  // No hold yet, so nothing moves; the giving window must not open it later.
  it('is dropped while it is still beginning, and its hold goes as the Host answers', async () => {
    composer().switchScopedDraftContext(KEY)
    queue.cancelEdit.mockResolvedValue(undefined)
    const hook = renderHook(() => useQueuedMessageEdit(SESSION, vi.fn()))
    let answer: (opened: unknown) => void = () => undefined
    queue.beginEdit.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    let beginning: Promise<void> = Promise.resolve()
    act(() => {
      beginning = hook.result.current.begin(QUEUED.id)
    })
    expect(useQueuedMessageEditStore.getState().edits[String(SESSION)]?.phase).toBe('beginning')

    const { handover } = handOverSessionDrafts(SESSION)
    const opened = {
      followUpId: QUEUED.id,
      holdId: 'hold-1',
      queueRevision: 7,
      leaseExpiresAt: 30_000,
      item: QUEUED,
    }
    await act(async () => {
      answer(opened)
      await beginning
    })

    expect(handover.followUpEdit).toBeUndefined()
    expect(useQueuedMessageEditStore.getState().edits).toEqual({})
    expect(queue.cancelEdit).toHaveBeenCalledExactlyOnceWith(opened)
  })
})
