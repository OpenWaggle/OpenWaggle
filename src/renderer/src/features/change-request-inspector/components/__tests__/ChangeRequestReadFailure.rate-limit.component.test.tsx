import { WorkingPath } from '@shared/types/brand'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { retryTime } from '../../model/change-request-time'
import { ChangeRequestChecksTab } from '../ChangeRequestChecksTab'
import { ChangeRequestPanel } from '../ChangeRequestPanel'
import type { InspectorContext } from '../inspector-links'
import { answerReads, inspectorApi, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const CONTEXT: InspectorContext = {
  ownerKey: 'session-a',
  provider: 'github',
  terminal: null,
  onRecheck: () => undefined,
}

/** Past the clock's 30 s tick, so `useNow` reads the new time. */
async function passTime(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
    await Promise.resolve()
  })
}

describe('a rate-limited read', () => {
  beforeEach(() => {
    resetInspectorApi()
    // Only the clock and its tick: the query client keeps its real timeouts.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('offers Try again once the host’s retry time has come, and not before', async () => {
    const retryAt = Date.now() + 60_000
    answerReads({ checks: { ok: false, code: 'rate-limited', message: 'x', retryAt } })
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `GitHub is limiting how often OpenWaggle reads. Try again after ${retryTime(retryAt)}.`,
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await passTime(31_000)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    await passTime(31_000)
    // The time has passed, so the sentence no longer names it.
    expect(screen.getByRole('alert')).toHaveTextContent(
      'GitHub was limiting how often OpenWaggle reads. You can try again now.',
    )
    answerReads()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No checks ran on this commit.')).toBeInTheDocument()
  })

  it('offers Try again after the read goes stale when the host gives no time', async () => {
    answerReads({ checks: { ok: false, code: 'rate-limited', message: 'x' } })
    renderWithQueryClient(<ChangeRequestChecksTab url={REQUEST_URL} context={CONTEXT} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub is limiting how often OpenWaggle reads and has not said for how long.',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await passTime(31_000)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('holds the header’s Refresh, and says why, until the shown tab’s retry time', async () => {
    const retryAt = Date.now() + 60_000
    answerReads({ checks: { ok: false, code: 'rate-limited', message: 'x', retryAt } })
    renderWithQueryClient(
      <ChangeRequestPanel
        sessionId="session-a"
        workingPath={WorkingPath('/repo/session-a')}
        requestUrl={REQUEST_URL}
        open
        onClose={vi.fn()}
        onSelectRequest={vi.fn()}
        onOpenDiff={vi.fn()}
        markdown={String}
      />,
    )
    // The Overview reads the checks, so their rate limit is the shown tab's.
    await screen.findByRole('heading', { name: 'Ship lifecycle panel' })
    const refresh = screen.getByRole('button', { name: 'Refresh change request' })
    await vi.waitFor(() => expect(refresh).toHaveAttribute('aria-disabled', 'true'))
    expect(refresh).toHaveAttribute(
      'title',
      `GitHub is limiting how often OpenWaggle reads. Refresh after ${retryTime(retryAt)}.`,
    )
    const panelReads = inspectorApi.getChangeRequestPanel.mock.calls.length
    fireEvent.click(refresh)
    expect(inspectorApi.getChangeRequestPanel).toHaveBeenCalledTimes(panelReads)

    await passTime(62_000)
    expect(refresh).toHaveAttribute('aria-disabled', 'false')
    expect(refresh).not.toHaveAttribute('title')
  })
})
