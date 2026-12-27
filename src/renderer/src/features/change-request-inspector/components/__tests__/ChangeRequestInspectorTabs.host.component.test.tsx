import { WorkingPath } from '@shared/types/brand'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import {
  answerReads,
  inspectorApi,
  pageDetail,
  REQUEST_URL,
  resetInspectorApi,
} from './inspector-fixtures'

const UNSUPPORTED = { ok: false, code: 'unsupported', message: 'Not in this test.' } as const

/*
 * The inspector draws the tabs the host can fill (ADR 0109): Checks needs `checks`, Conversation
 * `activity`; Overview, with the description, is always there. Until the detail answers, every
 * tab shows, as before the flags reached the window.
 */

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

function inspector() {
  return (
    <ChangeRequestPanel
      sessionId="session-a"
      workingPath={WorkingPath('/repo/session-a')}
      requestUrl={REQUEST_URL}
      open
      onClose={vi.fn()}
      onSelectRequest={vi.fn()}
      onOpenDiff={vi.fn()}
      markdown={String}
    />
  )
}

describe('the inspector tabs on a host', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  // Checked against `tabs` in `useChangeRequestReads` (use-change-request-abilities.ts).
  it('drops the tab the host cannot fill once the detail says so', async () => {
    answerReads({ detail: pageDetail({ checks: true }) })
    renderWithQueryClient(inspector())

    expect(await screen.findByRole('tab', { name: 'Checks' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Conversation' })).toBeNull())
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Checks'])
  })

  // Checked against `alone` in ChangeRequestInspectorTabs.tsx: Overview alone drew a strip with
  // one tab, and its body stays mounted when the strip goes.
  it('shows Overview alone without a strip on a host with neither checks nor a conversation', async () => {
    answerReads({ detail: pageDetail({}, 'Bounds the calls.') })
    renderWithQueryClient(inspector())

    const description = await screen.findByText('Bounds the calls.')
    await waitFor(() => expect(screen.queryByRole('tablist')).toBeNull())
    expect(screen.queryByRole('tabpanel')).toBeNull()
    expect(description).toBeInTheDocument()
  })

  // Checked against `shown` in ChangeRequestInspectorTabs.tsx: a chosen tab the host turned out to
  // lack stayed chosen, with no tab drawn for it and an empty panel.
  it('gives way to Overview when the chosen tab is one the host turns out to lack', async () => {
    let answerDetail: () => void = () => undefined
    const detailRead = new Promise<void>((resolve) => (answerDetail = resolve))
    inspectorApi.readChangeRequest.mockImplementation(
      async (_target: unknown, request: unknown) => {
        if (request !== 'detail') return { section: request, outcome: UNSUPPORTED }
        await detailRead
        return { section: 'detail', outcome: pageDetail({ activity: true }) }
      },
    )
    const user = userEvent.setup()
    renderWithQueryClient(inspector())
    await user.click(await screen.findByRole('tab', { name: 'Checks' }))

    answerDetail()
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Checks' })).toBeNull())
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Overview')
  })
})
