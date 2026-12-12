import type { SessionSummary } from '@shared/types/session'
import type {
  ReturnedSessionDrafts,
  SessionDraftHandover,
  SessionPopOutDraftSync,
} from '@shared/types/session-pop-out'
import { vi } from 'vitest'

/**
 * The preload calls the draft handover tests answer (`draft-handover.test-harness.tsx`). A module
 * of its own, which imports nothing that reads the preload, so a test's `vi.mock` of the preload
 * can load it.
 */
function draftHandoverIpc() {
  const requested: {
    listener: ((request: { sessionId: string; discard: boolean }) => void) | null
  } = { listener: null }
  const returned: { listener: (() => void) | null } = { listener: null }
  return {
    requested,
    discardPreparedAttachment: vi.fn(async () => undefined),
    readSessionPopOutDrafts: vi.fn<() => Promise<SessionDraftHandover | null>>(async () => null),
    syncSessionPopOutDrafts: vi.fn<(sync: SessionPopOutDraftSync) => Promise<void>>(
      async () => undefined,
    ),
    takeReturnedSessionDrafts: vi.fn<() => Promise<readonly ReturnedSessionDrafts[]>>(
      async () => [],
    ),
    onSessionPopOutDraftsRequested: (
      listener: (request: { sessionId: string; discard: boolean }) => void,
    ) => {
      requested.listener = listener
      return () => undefined
    },
    returned,
    onSessionPopOutDraftsReturned: (listener: () => void) => {
      returned.listener = listener
      return () => undefined
    },
    listSessionsByIds: vi.fn<(ids: readonly string[]) => Promise<readonly SessionSummary[]>>(
      async () => [],
    ),
    getSessionPopOutState: async () => ({ sessionId: null }),
  }
}

export const ipc = draftHandoverIpc()
