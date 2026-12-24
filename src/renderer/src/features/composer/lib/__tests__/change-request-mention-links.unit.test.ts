import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { linkMentionedChangeRequests } from '../change-request-mention-links'

/** What the linking is handed: where the delivered message went. */
interface LinkPeers {
  readonly deliveredTo: () => SessionId | null
}

const { linkWhenDelivered } = vi.hoisted(() => ({
  linkWhenDelivered:
    vi.fn<(urls: readonly string[], delivered: unknown, peers: LinkPeers) => void>(),
}))

vi.mock('@/features/session-summary', () => ({
  loadSessionSummaryComponents: async () => ({ linkWhenDelivered }),
}))

vi.mock('@/queries/query-client', () => ({ rendererQueryClient: {} }))

const URL = 'https://github.com/acme/app/pull/12'

/** The Session the linking settles on once the send is delivered. */
async function deliveredTo() {
  await vi.waitFor(() => expect(linkWhenDelivered).toHaveBeenCalled())
  const peers = linkWhenDelivered.mock.calls[0]?.[2]
  return peers?.deliveredTo()
}

beforeEach(() => {
  linkWhenDelivered.mockReset()
  useChatStore.setState({ activeSessionId: null })
})

describe('linking a sent message’s mentions', () => {
  it('links a first message’s mentions to the Session it made', async () => {
    linkMentionedChangeRequests([URL], Promise.resolve(true))
    useChatStore.setState({ activeSessionId: SessionId('made-by-the-send') })

    expect(await deliveredTo()).toBe('made-by-the-send')
  })

  it('links a Parallel Waggle’s mentions to the Session the composer showed', async () => {
    useChatStore.setState({ activeSessionId: SessionId('shown') })

    linkMentionedChangeRequests([URL], Promise.resolve(true), { shownOnly: true })

    expect(await deliveredTo()).toBe('shown')
  })

  it('links a Parallel Waggle’s mentions to no Session it started', async () => {
    linkMentionedChangeRequests([URL], Promise.resolve(true), { shownOnly: true })
    // Its Attempts are Sessions of their own; none is the one the person sent from.
    useChatStore.setState({ activeSessionId: SessionId('an-attempt') })

    expect(await deliveredTo()).toBeNull()
  })
})
