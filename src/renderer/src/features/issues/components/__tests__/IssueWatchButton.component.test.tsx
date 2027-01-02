import { SessionId } from '@shared/types/brand'
import type { LinkedIssue } from '@shared/types/linked-issue'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IssueWatchButton } from '../IssueWatchButton'

const { startWatch, stopWatch, issuesState, showToast } = vi.hoisted(() => {
  const state: { issues: readonly LinkedIssue[]; loaded: boolean; error: string | null } = {
    issues: [],
    loaded: true,
    error: null,
  }
  return {
    startWatch: vi.fn<(target: { url: string }) => Promise<{ status: string; message?: string }>>(
      async () => ({ status: 'started' }),
    ),
    stopWatch: vi.fn<(target: { url: string }) => Promise<{ status: string; message?: string }>>(
      async () => ({ status: 'stopped' }),
    ),
    issuesState: state,
    showToast: vi.fn(),
  }
})

vi.mock('@/queries/linked-issues', () => ({
  useSessionLinkedIssues: () => issuesState,
  useLinkedIssueActions: () => ({ startWatch, stopWatch }),
}))

vi.mock('@/shell/ui-store', () => ({
  useUIStore: (select: (state: { showToast: typeof showToast }) => unknown) =>
    select({ showToast }),
}))

const SESSION = SessionId('session-1')
const URL = 'https://gitlab.example.test/acme/widgets/-/issues/7'

function linked(watched: boolean) {
  const link: LinkedIssue = {
    sessionId: SESSION,
    key: 'issue:gitlab.example.test/acme/widgets#7',
    identity: {
      tracker: 'gitlab',
      host: 'gitlab.example.test',
      owner: 'acme',
      repository: 'widgets',
      number: 7,
      url: URL,
    },
    source: 'person',
    linkedAt: 1_000,
    watch: watched ? { startedBy: 'person', startedAt: 1_000, lastReadAt: 2_000 } : null,
    snapshot: null,
  }
  return link
}

beforeEach(() => {
  startWatch.mockClear()
  stopWatch.mockClear()
  showToast.mockClear()
  issuesState.issues = []
})

describe('IssueWatchButton', () => {
  it('says Watch for an issue the Session does not watch, and starts the watch on a click', async () => {
    render(<IssueWatchButton url={URL} sessionId={SESSION} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))

    await waitFor(() => {
      expect(startWatch).toHaveBeenCalledWith({ url: URL })
    })
    expect(stopWatch).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
  })

  it('says Watching while a link of the Session carries a watch, and stops it on a click', async () => {
    issuesState.issues = [linked(true)]
    render(<IssueWatchButton url={`${URL}/`} sessionId={SESSION} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watching' }))

    await waitFor(() => {
      expect(stopWatch).toHaveBeenCalledWith({ url: `${URL}/` })
    })
    expect(startWatch).not.toHaveBeenCalled()
  })

  it('stays Off for an issue linked without a watch', () => {
    issuesState.issues = [linked(false)]
    render(<IssueWatchButton url={URL} sessionId={SESSION} />)

    expect(screen.getByRole('button', { name: 'Watch' })).toBeTruthy()
  })

  it("shows the Host's refusal and a lost call as a toast", async () => {
    startWatch.mockResolvedValueOnce({
      status: 'refused',
      message: 'OpenWaggle can watch issues on GitHub, GitLab and TanStack Source only.',
    })
    render(<IssueWatchButton url={URL} sessionId={SESSION} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        'OpenWaggle can watch issues on GitHub, GitLab and TanStack Source only.',
        'error',
      )
    })

    startWatch.mockResolvedValueOnce({ status: 'failed', message: 'The Host did not answer.' })
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    await waitFor(() => {
      expect(showToast).toHaveBeenLastCalledWith('The Host did not answer.', 'error')
    })
  })

  it('ignores a second click while the first is in flight', async () => {
    const flight: { finish: (() => void) | null } = { finish: null }
    startWatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          flight.finish = () => resolve({ status: 'started' })
        }),
    )
    render(<IssueWatchButton url={URL} sessionId={SESSION} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    expect(startWatch).toHaveBeenCalledOnce()
    flight.finish?.()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Watch' }).getAttribute('aria-busy')).toBeNull()
    })
  })
})
