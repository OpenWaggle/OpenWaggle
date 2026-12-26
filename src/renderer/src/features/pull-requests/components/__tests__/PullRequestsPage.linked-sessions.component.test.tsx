import type { ChangeRequestLinkedSession } from '@shared/types/change-request-linked-sessions'
import { SessionId } from '@shared/types/brand'
import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hostRows, pageList, pageRow } from '../../lib/__tests__/pull-requests.test-utils'
import {
  answerRequest,
  DETAIL_HEADING,
  PAGE_DETAIL,
  REQUEST_KEY,
  REQUEST_URL,
} from './pull-requests-page.detail-fixtures'
import {
  host,
  hostApi,
  hostSessionListChanged,
  renderPullRequestsPage,
  resetPage,
} from './pull-requests-page.test-utils'

/*
 * A Session that works on a request leaves the page when it is deleted or archived, while the
 * page stays open: the row's "1 session" and the detail's "Open Session" go (issue #702).
 */

const bridge = vi.hoisted(() => ({ api: {} }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(bridge),
}))

const ROW = pageRow(10655, {
  title: PAGE_DETAIL.detail.title,
  url: REQUEST_URL,
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'tools' },
})

const SESSION: ChangeRequestLinkedSession = {
  sessionId: SessionId('session-21'),
  title: '#10655 Fix the glab timeout',
  projectPath: '/work/tools',
  watching: false,
  archived: false,
  onRequestBranch: false,
}

let api = hostApi()

/** The Host's links: the Session links the request, until `unlinked`. */
let linked = true

beforeEach(() => {
  resetPage()
  linked = true
  api = hostApi()
  // A request in a project, so Work on this is the page's filled action when no Session works on it.
  api.readChangeRequest.mockImplementation(async (target, request) =>
    request === 'detail'
      ? {
          section: 'detail',
          outcome: { ok: true, value: { ...PAGE_DETAIL, projectPath: '/work/tools' } },
        }
      : answerRequest(target, request),
  )
  api.readChangeRequestLinkedSessions.mockImplementation(async () => ({
    requests: [{ key: REQUEST_KEY, sessions: linked ? [SESSION] : [] }],
  }))
  bridge.api = api
  host.lists.set('review-requested', pageList(hostRows([ROW])))
  host.lists.set('mine', pageList())
  host.lists.set('involved', pageList())
})

async function renderLinked() {
  await renderPullRequestsPage(`?request=${encodeURIComponent(REQUEST_URL)}`)
  await screen.findByRole('heading', { name: DETAIL_HEADING }, { timeout: 5000 })
  await screen.findByRole('button', { name: `1 session: open ${SESSION.title}` })
  await screen.findByRole('button', { name: 'Open Session' })
}

function linkedReads() {
  return api.readChangeRequestLinkedSessions.mock.calls.length
}

describe('a Session that works on a request', () => {
  // Fails without the `session-list-changed` branch in `subscribe`
  // (queries/change-request-page-events.ts): the reads kept the deleted Session until the page
  // mounted again.
  it.each(['deleted', 'archived'] as const)(
    'leaves the row and the detail when it is %s',
    async (change) => {
      await renderLinked()
      linked = false

      hostSessionListChanged(SESSION.sessionId, change)

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Open Session' })).toBeNull())
      expect(screen.queryByRole('button', { name: /1 session/ })).toBeNull()
      expect(screen.getByRole('button', { name: 'Work on this' })).toHaveClass('bg-accent-fill')
    },
  )

  it('reads nothing again for a Session the page does not show', async () => {
    await renderLinked()
    const reads = linkedReads()

    hostSessionListChanged('session-other', 'deleted')
    hostSessionListChanged(SESSION.sessionId, 'updated')

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(linkedReads()).toBe(reads)
    expect(screen.getByRole('button', { name: 'Open Session' })).toBeInTheDocument()
  })
})
