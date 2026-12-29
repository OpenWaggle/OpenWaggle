import { SessionId, WorkingPath } from '@shared/types/brand'
import type { ChangeRequestWatch } from '@shared/types/change-request-watch'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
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

/* Story 21: unlinking the shown request from the inspector's Session. */

const unlinkCall = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', async () => ({
  api: {
    ...(await import('./inspector-fixtures')).inspectorApi,
    unlinkChangeRequest: unlinkCall,
  },
}))

const OTHER_URL = 'https://github.com/o/r/pull/9'
const MENU = 'More actions for this pull request'
const WATCH: ChangeRequestWatch = {
  until: 'checks',
  startedBy: 'person',
  startedAt: 1,
  checksRunning: false,
}

function link(url: string, watch: ChangeRequestWatch | null = null) {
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

function showInspector() {
  const onClose = vi.fn()
  const onSelectRequest = vi.fn()
  renderWithQueryClient(
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={onClose}
      onSelectRequest={onSelectRequest}
      onOpenDiff={vi.fn()}
      markdown={String}
    />,
  )
  return { onClose, onSelectRequest }
}

async function chooseUnlink(name = 'Unlink from session') {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: MENU }))
  const menu = await screen.findByRole('menu', { name: MENU })
  await user.click(within(menu).getByRole('menuitem', { name }))
}

describe('unlinking from the inspector', () => {
  beforeEach(() => {
    resetInspectorApi()
    unlinkCall.mockReset().mockResolvedValue({ status: 'unlinked' })
  })

  // Failed before `useInspectorUnlink`: the inspector had no Unlink, only Summary rows did.
  it('unlinks the request, then shows the Session’s next linked request', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL), link(OTHER_URL)])
    inspectorApi.getChangeRequestPanel.mockResolvedValue(
      panelSnapshot(requestDetails(), [requestDetails({ url: OTHER_URL, reference: '9' })]),
    )
    const { onClose, onSelectRequest } = showInspector()

    await chooseUnlink()

    expect(unlinkCall).toHaveBeenCalledWith(SessionId('session-a'), { url: REQUEST_URL })
    await waitFor(() => expect(onSelectRequest).toHaveBeenCalledWith(OTHER_URL))
    expect(onClose).not.toHaveBeenCalled()
  })

  // Failed before `useTitleFocusOnArrival`: the panel mounts anew per request, and focus fell to
  // the page once the next request showed. The switch lands late, as the route's does, so the
  // outgoing panel renders again first and must not take the focus meant for the next one.
  it('puts focus on the next request’s title once it shows', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL), link(OTHER_URL)])
    const other = requestDetails({ url: OTHER_URL, reference: '9', title: 'The next request' })
    inspectorApi.getChangeRequestPanel.mockImplementation((_s: unknown, _w: unknown, url: string) =>
      Promise.resolve(
        url === OTHER_URL
          ? panelSnapshot(other, [requestDetails()])
          : panelSnapshot(requestDetails(), [other]),
      ),
    )
    function Switching() {
      const [url, setUrl] = useState(REQUEST_URL)
      return (
        <ChangeRequestPanel
          sessionId="session-a"
          workingPath={WorkingPath('/repo/session-a')}
          requestUrl={url}
          open
          onClose={vi.fn()}
          onSelectRequest={(next) => setTimeout(() => setUrl(next), 50)}
          onOpenDiff={vi.fn()}
          markdown={String}
        />
      )
    }
    renderWithQueryClient(<Switching />)

    await chooseUnlink()

    expect(await screen.findByRole('heading', { name: 'The next request' })).toHaveFocus()
  })

  it('closes the inspector when it was the Session’s only link, and says it ends a watch', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL, WATCH)])
    const { onClose, onSelectRequest } = showInspector()

    await chooseUnlink('Unlink and stop watching')

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onSelectRequest).not.toHaveBeenCalled()
  })

  it('stays and says why when the call does not reach the Host', async () => {
    inspectorApi.listLinkedChangeRequests.mockResolvedValue([link(REQUEST_URL)])
    unlinkCall.mockRejectedValue(new Error('The Session Host is not running.'))
    const { onClose } = showInspector()

    await chooseUnlink()

    expect(await screen.findByText(/The Session Host is not running/u)).toBeVisible()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers nothing to unlink for a request the Session does not link', async () => {
    showInspector()

    await screen.findByRole('button', { name: 'Merge' })
    expect(screen.queryByRole('button', { name: MENU })).toBeNull()
  })
})
