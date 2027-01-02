import { SessionId } from '@shared/types/brand'
import type { IssueLinkedSession } from '@shared/types/issue-page'
import type { LinkedIssue } from '@shared/types/linked-issue'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IssueDetailWatch } from '../IssueDetailWatch'

const { startWatch, stopWatch, issuesBySession } = vi.hoisted(() => ({
  startWatch: vi.fn<(target: { url: string }) => Promise<{ status: string }>>(async () => ({
    status: 'started',
  })),
  stopWatch: vi.fn<(target: { url: string }) => Promise<{ status: string }>>(async () => ({
    status: 'stopped',
  })),
  issuesBySession: new Map<string, readonly LinkedIssue[]>(),
}))

vi.mock('@/queries/linked-issues', () => ({
  useSessionLinkedIssues: (sessionId: string) => ({
    issues: issuesBySession.get(sessionId) ?? [],
    loaded: true,
    error: null,
  }),
  useLinkedIssueActions: (sessionId: string) => ({
    startWatch: (target: { url: string }) => {
      void sessionId
      return startWatch(target)
    },
    stopWatch: (target: { url: string }) => stopWatch(target),
  }),
}))
vi.mock('@/shell/ui-store', () => ({
  useUIStore: (select: (state: { showToast: () => void }) => unknown) =>
    select({ showToast: () => {} }),
}))

const URL = 'https://github.com/acme/widgets/issues/7'

function session(id: string, archived = false) {
  const linked: IssueLinkedSession = {
    sessionId: SessionId(id),
    title: `Session ${id}`,
    projectPath: '/work/widgets',
    archived,
  }
  return linked
}

function link(id: string, watched: boolean) {
  const issue: LinkedIssue = {
    sessionId: SessionId(id),
    key: 'issue:github.com/acme/widgets#7',
    identity: {
      tracker: 'github',
      host: 'github.com',
      owner: 'acme',
      repository: 'widgets',
      number: 7,
      url: URL,
    },
    source: 'person',
    linkedAt: 1,
    watch: watched ? { startedBy: 'person', startedAt: 1, lastReadAt: 2 } : null,
    snapshot: null,
  }
  return issue
}

beforeEach(() => {
  startWatch.mockClear()
  stopWatch.mockClear()
  issuesBySession.clear()
})

describe('Watch on the issue detail', () => {
  it('says what to do first while no Session links the issue, and starts nothing', () => {
    render(<IssueDetailWatch url={URL} linked={[]} />)

    const button = screen.getByRole('button', { name: 'Watch' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAttribute('title', expect.stringContaining('Work on this'))
    fireEvent.click(button)
    expect(startWatch).not.toHaveBeenCalled()
  })

  it('ignores an archived Session', () => {
    render(<IssueDetailWatch url={URL} linked={[session('a', true)]} />)
    expect(screen.getByRole('button', { name: 'Watch' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('toggles the watch of the one linked Session, Watch then Watching', async () => {
    issuesBySession.set('a', [link('a', false)])
    render(<IssueDetailWatch url={URL} linked={[session('a')]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    await waitFor(() => expect(startWatch).toHaveBeenCalledWith({ url: URL }))
  })

  it('shows Watching while the Session watches, and stops it on a click', async () => {
    issuesBySession.set('a', [link('a', true)])
    render(<IssueDetailWatch url={URL} linked={[session('a')]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watching' }))
    await waitFor(() => expect(stopWatch).toHaveBeenCalledWith({ url: URL }))
  })

  it('lists several Sessions with each one’s On or Off, and toggles the one chosen', async () => {
    issuesBySession.set('a', [link('a', true)])
    issuesBySession.set('b', [link('b', false)])
    render(<IssueDetailWatch url={URL} linked={[session('a'), session('b')]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }))
    const menu = screen.getByRole('menu', { name: 'Watch with a session' })
    const a = within(menu).getByRole('menuitemcheckbox', { name: /Session a/ })
    const b = within(menu).getByRole('menuitemcheckbox', { name: /Session b/ })
    expect(a).toHaveAttribute('aria-checked', 'true')
    expect(a).toHaveTextContent('On')
    expect(b).toHaveAttribute('aria-checked', 'false')
    expect(b).toHaveTextContent('Off')

    fireEvent.click(b)
    await waitFor(() => expect(startWatch).toHaveBeenCalledTimes(1))
    expect(stopWatch).not.toHaveBeenCalled()
  })
})
