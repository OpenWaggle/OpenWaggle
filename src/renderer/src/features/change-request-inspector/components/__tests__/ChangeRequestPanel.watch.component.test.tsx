import { SessionId, WorkingPath } from '@shared/types/brand'
import type { ChangeRequestWatch } from '@shared/types/change-request-watch'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  inspectorApi,
  panelSnapshot,
  REQUEST_URL,
  requestDetails,
  resetInspectorApi,
} from './inspector-fixtures'

const watchCalls = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: {
    ...(await import('./inspector-fixtures')).inspectorApi,
    startChangeRequestWatch: watchCalls.start,
    stopChangeRequestWatch: watchCalls.stop,
  },
}))

const WATCH: ChangeRequestWatch = {
  until: 'checks',
  startedBy: 'person',
  startedAt: 1,
  checksRunning: false,
}

/** Session `session-a`'s link of `url`, read once, with its watch. */
function link(url: string, watch: ChangeRequestWatch | null) {
  const identity = linkedChangeRequestIdentityFromUrl(url)
  if (!identity) throw new Error('Not a request URL.')
  const value: LinkedChangeRequest = {
    sessionId: SessionId('session-a'),
    key: linkedChangeRequestKey(identity),
    identity,
    source: 'person',
    linkedAt: 1,
    snapshot: null,
    watch,
  }
  return value
}

function inspector(requestUrl: string) {
  return (
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={requestUrl}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />
  )
}

describe('the inspector and the requests a Session links', () => {
  beforeEach(() => {
    resetInspectorApi()
    inspectorApi.getChangeRequestPanel.mockResolvedValue(panelSnapshot())
    watchCalls.start.mockReset().mockResolvedValue({ status: 'started' })
    watchCalls.stop.mockReset().mockResolvedValue({ status: 'stopped' })
  })

  it('starts a watch of a request the Session links, then stops it', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL, null)])
    renderWithQueryClient(inspector(`${REQUEST_URL}?diff=split`))

    const start = await screen.findByRole('button', { name: 'Watch #7 until checks finish' })
    // The Host answers the next read of the links with the watch the start made.
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL, WATCH)])
    fireEvent.click(start)

    const stop = await screen.findByRole('button', { name: 'Stop watching #7' })
    expect(watchCalls.start).toHaveBeenCalledWith('session-a', { url: REQUEST_URL }, 'checks')
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL, null)])
    fireEvent.click(stop)

    expect(
      await screen.findByRole('button', { name: 'Watch #7 until checks finish' }),
    ).toBeVisible()
    expect(watchCalls.stop).toHaveBeenCalledWith('session-a', { url: REQUEST_URL })
  })

  it('offers no watch for a request the Session does not link', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([
      link('https://github.com/o/r/pull/8', null),
    ])
    renderWithQueryClient(inspector(REQUEST_URL))

    expect(await screen.findByRole('heading', { name: 'Ship lifecycle panel' })).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Watch / })).toBeNull()
  })

  it('lists the requests in the order the Host gives, its main request first', async () => {
    const main = requestDetails({ url: 'https://github.com/o/r/pull/9', title: 'Main request' })
    const selected = requestDetails()
    inspectorApi.getChangeRequestPanel.mockResolvedValue({
      ok: true,
      snapshot: { ...panelSnapshot().snapshot, changeRequests: [main, selected] },
    })
    renderWithQueryClient(inspector(REQUEST_URL))

    const picker = await screen.findByLabelText('This Session’s requests')
    expect(
      within(picker)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Main request', 'Ship lifecycle panel'])
  })
})
