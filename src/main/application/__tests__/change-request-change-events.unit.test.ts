import type { ChangeRequestsChangedEvent } from '@shared/types/change-request-page'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChangeRequestEventPublisher } from '../change-request-change-events'

/* The sessionless `change-requests-changed` event (ADR 0108). */

const REPOSITORY = {
  provider: 'github' as const,
  host: 'github.com',
  owner: 'Acme',
  repository: 'App',
}

afterEach(() => {
  vi.useRealTimers()
})

describe('change-requests-changed', () => {
  it("gathers one request's changes into one event, a write winning over reads", () => {
    vi.useFakeTimers()
    const published: ChangeRequestsChangedEvent[] = []
    const publisher = createChangeRequestEventPublisher((event) => published.push(event), 100)

    publisher.onChange({ repository: REPOSITORY, number: 7, reason: 'write' })
    publisher.onChange({ repository: REPOSITORY, number: 7, reason: 'read-changed' })
    publisher.onChange({
      repository: {
        provider: 'gitlab',
        host: 'gitlab.com',
        owner: 'group/sub',
        repository: 'tool',
      },
      number: 3,
      reason: 'host-event',
    })
    expect(published).toEqual([])
    vi.advanceTimersByTime(100)

    expect(published).toEqual([
      {
        kind: 'change-requests-changed',
        key: 'github:github.com/acme/app#7',
        url: 'https://github.com/Acme/App/pull/7',
        change: 'write',
      },
      {
        kind: 'change-requests-changed',
        key: 'gitlab:gitlab.com/group/sub/tool#3',
        url: 'https://gitlab.com/group/sub/tool/-/merge_requests/3',
        change: 'read',
      },
    ])
  })

  it('publishes nothing after it stops', () => {
    vi.useFakeTimers()
    const publish = vi.fn()
    const publisher = createChangeRequestEventPublisher(publish, 100)

    publisher.onChange({ repository: REPOSITORY, number: 7, reason: 'invalidated' })
    publisher.stop()
    vi.advanceTimersByTime(100)

    expect(publish).not.toHaveBeenCalled()
  })
})
