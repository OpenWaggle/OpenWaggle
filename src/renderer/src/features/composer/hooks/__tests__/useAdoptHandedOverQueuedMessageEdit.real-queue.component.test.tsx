import { decodeFollowUpEditHoldReference } from '@shared/schemas/session-control'
import { SessionId } from '@shared/types/brand'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { useComposerStore } from '../../state/composer-store'
import { useQueuedMessageEditStore } from '../../state/queued-message-edit-store'
import { useAdoptHandedOverQueuedMessageEdit } from '../useAdoptHandedOverQueuedMessageEdit'

/*
 * The handed-over edit is adopted through the real queue hook and the real client, against the main
 * process's own decode of the channel's argument. The other tests of this hook replace the queue,
 * so none of them could see that every adoption was refused.
 */
const SESSION = SessionId('popped-out')
const KEY = `project:/repo:session:${SESSION}:main`

const ipc = vi.hoisted(() => ({
  querySessionControl: vi.fn(),
  mutateSessionControl: vi.fn(),
  adoptFollowUpEdit: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

/** The queue as the Host lists it: one Follow-up this user holds for editing. */
function heldQueue() {
  return {
    contractVersion: 2,
    requestId: 'query',
    outcome: {
      operation: 'queue-list',
      sessionId: SESSION,
      queueState: 'running',
      queueRevision: 8,
      activeRunId: 'run-1',
      items: [
        {
          followUpId: 'follow-up-1',
          position: 0,
          createdAt: 10,
          deliveryState: 'pending',
          intent: { text: 'Queued text', attachmentIds: [], callerId: 'gui:local-user' },
          editable: true,
          attachments: [],
          editHold: {
            holdId: 'hold-1',
            baseQueueRevision: 8,
            holderIsCaller: true,
            acquiredAt: 100,
            leaseExpiresAt: 30_100,
          },
        },
      ],
      omittedBodyCount: 0,
    },
  }
}

function wrapper({ children }: { readonly children: ReactNode }) {
  return <QueryClientProvider client={createRendererQueryClient()}>{children}</QueryClientProvider>
}

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState(), true)
  useQueuedMessageEditStore.setState({ edits: {} })
  ipc.querySessionControl.mockReset().mockResolvedValue(heldQueue())
  ipc.mutateSessionControl.mockReset()
  // What `session-control-handler.ts` does with the argument: any other field throws.
  ipc.adoptFollowUpEdit.mockReset().mockImplementation(async (hold: unknown) => {
    decodeFollowUpEditHoldReference(hold)
    return true
  })
})

it('adopts the handed-over hold through the real channel argument, and opens the edit', async () => {
  // As `receiveSessionDrafts` leaves it: the draft holds the edit, the hold waits to be adopted.
  useComposerStore.getState().switchScopedDraftContext(KEY)
  useComposerStore.getState().setInput('edited text')
  useQueuedMessageEditStore.setState({
    edits: {
      [SESSION]: {
        phase: 'beginning',
        followUpId: 'follow-up-1',
        contextKey: KEY,
        adoptHoldId: 'hold-1',
      },
    },
  })

  renderHook(() => useAdoptHandedOverQueuedMessageEdit(SESSION), { wrapper })

  await waitFor(() =>
    expect(useQueuedMessageEditStore.getState().edits[SESSION]).toMatchObject({
      phase: 'editing',
      followUpId: 'follow-up-1',
      contextKey: KEY,
      based: { holdId: 'hold-1', queueRevision: 8 },
    }),
  )
  expect(ipc.adoptFollowUpEdit).toHaveBeenCalledExactlyOnceWith({
    sessionId: SESSION,
    followUpId: 'follow-up-1',
    holdId: 'hold-1',
  })
  await expect(ipc.adoptFollowUpEdit.mock.results[0]?.value).resolves.toBe(true)
  // Nothing was given up: the hold stays with this window's edit.
  expect(ipc.mutateSessionControl).not.toHaveBeenCalled()
  expect(useComposerStore.getState().input).toBe('edited text')
})
