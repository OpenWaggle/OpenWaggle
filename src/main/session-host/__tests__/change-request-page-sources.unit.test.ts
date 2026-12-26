import type { ChangeRequestsChangedEvent } from '@shared/types/change-request-page'
import type { SessionProjectPage } from '@shared/types/session'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createChangeRequestEventPublisher,
  listPageProjectPaths,
} from '../change-request-page-sources'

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

describe("the page's projects", () => {
  function sessionsListing(pages: readonly SessionProjectPage[]) {
    const cursors: (string | undefined)[] = []
    return {
      cursors,
      listProjectPage: (_limit: number, cursor?: string) => {
        cursors.push(cursor)
        return Effect.succeed(pages[cursors.length - 1] ?? { paths: [] })
      },
    }
  }

  it('lists the open and recent projects of Settings, which may have no Session, then each Session project once', async () => {
    const sessions = sessionsListing([
      { paths: ['/code/app', '/code/api'], nextCursor: 'next' },
      { paths: ['/code/site'] },
    ])

    const paths = await Effect.runPromise(
      listPageProjectPaths(sessions, {
        projectPath: '/code/OpenWaggle',
        recentProjects: ['/code/recent', '/code/OpenWaggle', '/code/app'],
      }),
    )

    expect(paths).toEqual([
      '/code/OpenWaggle',
      '/code/recent',
      '/code/app',
      '/code/api',
      '/code/site',
    ])
    expect(sessions.cursors).toEqual([undefined, 'next'])
  })

  it('lists the Sessions’ projects alone when no project is open', async () => {
    const paths = await Effect.runPromise(
      listPageProjectPaths(sessionsListing([{ paths: ['/code/app'] }]), {
        projectPath: null,
        recentProjects: [],
      }),
    )

    expect(paths).toEqual(['/code/app'])
  })
})
