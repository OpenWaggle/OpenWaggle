import { SessionId } from '@shared/types/brand'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { linkWhenDelivered } from '../link-mentioned-change-requests'

const { linkChangeRequest } = vi.hoisted(() => ({ linkChangeRequest: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ linkChangeRequest }),
}))

const SESSION = SessionId('session-1')
const URL_A = 'https://github.com/acme/app/pull/12'
const URL_B = 'https://github.com/acme/app/pull/13'

function peers(sessionId: SessionId | null = SESSION) {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  return { peers: { deliveredTo: () => sessionId, queryClient }, invalidate }
}

function shownToast() {
  return useUIStore.getState().toastData
}

beforeEach(() => {
  linkChangeRequest.mockReset()
  useUIStore.setState(useUIStore.getInitialState())
})

describe('linkWhenDelivered', () => {
  it('links each mentioned request to the Session the message went to', async () => {
    linkChangeRequest.mockResolvedValue({ status: 'linked', link: {} })
    const { peers: given, invalidate } = peers()

    await linkWhenDelivered([URL_A, URL_B], Promise.resolve(true), given)

    expect(linkChangeRequest.mock.calls).toEqual([
      [SESSION, { url: URL_A }],
      [SESSION, { url: URL_B }],
    ])
    expect(invalidate).toHaveBeenCalled()
    expect(shownToast()).toBeNull()
  })

  it('links nothing when the message was not delivered', async () => {
    await linkWhenDelivered([URL_A], Promise.resolve(false), peers().peers)
    await linkWhenDelivered([URL_A], Promise.reject(new Error('lost')), peers().peers)

    expect(linkChangeRequest).not.toHaveBeenCalled()
  })

  it('links nothing when the Session the message went to is no longer known', async () => {
    await linkWhenDelivered([URL_A], Promise.resolve(true), peers(null).peers)

    expect(linkChangeRequest).not.toHaveBeenCalled()
  })

  it('tells the person the Host refused, and rereads nothing when nothing was linked', async () => {
    linkChangeRequest.mockResolvedValue({
      status: 'refused',
      reason: 'invalid-url',
      message: 'That address is not a pull request.',
    })
    const { peers: given, invalidate } = peers()

    await linkWhenDelivered([URL_A], Promise.resolve(true), given)

    expect(shownToast()).toMatchObject({
      message: 'That address is not a pull request.',
      variant: 'error',
    })
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('tells the person when the link did not reach the Host, without failing', async () => {
    linkChangeRequest.mockRejectedValue(new Error('Session Host unreachable'))

    await expect(
      linkWhenDelivered([URL_A], Promise.resolve(true), peers().peers),
    ).resolves.toBeUndefined()

    expect(shownToast()?.variant).toBe('error')
  })
})
