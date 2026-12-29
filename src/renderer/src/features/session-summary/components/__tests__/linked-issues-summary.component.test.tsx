import { SessionId } from '@shared/types/brand'
import type { LinkedIssue } from '@shared/types/linked-issue'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { LinkedChangeRequestsSection } from '../LinkedChangeRequestsSection'
import { LinkedItemsPanel } from '../LinkedItemsPanel'

const { linkSpy, unlinkSpy, issuesState } = vi.hoisted(() => {
  const state: { issues: readonly LinkedIssue[]; loaded: boolean; error: string | null } = {
    issues: [],
    loaded: true,
    error: null,
  }
  return {
    linkSpy: vi.fn(async () => ({ status: 'linked' as const })),
    unlinkSpy: vi.fn(async () => ({ status: 'unlinked' as const })),
    issuesState: state,
  }
})

vi.mock('@/queries/linked-change-requests', () => ({
  useSessionLinkedChangeRequests: () => ({ requests: [], loaded: true, error: null }),
  useLinkedChangeRequestActions: () => ({
    link: vi.fn(async () => ({ status: 'linked' })),
    unlink: vi.fn(async () => ({ status: 'unlinked' })),
    watch: vi.fn(async () => ({ status: 'watching' })),
    stopWatch: vi.fn(async () => ({ status: 'stopped' })),
  }),
}))

vi.mock('@/queries/linked-issues', () => ({
  useSessionLinkedIssues: () => issuesState,
  useLinkedIssueActions: () => ({ link: linkSpy, unlink: unlinkSpy }),
}))

const SESSION = SessionId('session-1')

const LINKED_ISSUE: LinkedIssue = {
  sessionId: SESSION,
  key: 'github:github.com/acme/widgets#42',
  identity: {
    tracker: 'github',
    host: 'github.com',
    owner: 'acme',
    repository: 'widgets',
    number: 42,
    url: 'https://github.com/acme/widgets/issues/42',
  },
  source: 'person',
  linkedAt: 1_000,
  snapshot: {
    title: 'Wire linked issues into Summary and Linked items',
    state: 'open',
    stateReason: null,
    labels: [],
    commentCount: 3,
    updatedAt: 2_000,
    readAt: 2_000,
  },
}

function renderWithQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

describe('Session Summary and Linked items panel for linked issues', () => {
  it('lists linked issues in Session Summary and supports unlinking', () => {
    issuesState.issues = [LINKED_ISSUE]
    renderWithQuery(
      <LinkedChangeRequestsSection
        sessionId={SESSION}
        branchRequestUrl={null}
        remote={null}
        expanded
        onExpandedChange={vi.fn()}
        opener={{
          destination: 'inspector',
          openInInspector: vi.fn(),
          openOnWebsite: vi.fn(),
        }}
      />,
    )
    expect(screen.getByText('Wire linked issues into Summary and Linked items')).toBeTruthy()
    expect(screen.getByText('acme/widgets #42')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: 'Unlink acme/widgets #42 from this session' }),
    )
    expect(unlinkSpy).toHaveBeenCalledWith({ url: LINKED_ISSUE.identity.url })
  })

  it('lists linked issues in LinkedItemsPanel and links an issue URL', () => {
    issuesState.issues = [LINKED_ISSUE]
    renderWithQuery(
      <LinkedItemsPanel
        session={{ id: SESSION, projectPath: '/repo' }}
        openInInspector={vi.fn()}
      />,
    )
    expect(screen.getByText('Wire linked issues into Summary and Linked items')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Link an issue' }))
    const input = screen.getByPlaceholderText('Paste an issue address')
    fireEvent.change(input, {
      target: { value: 'https://github.com/acme/widgets/issues/99' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Link' }))
    expect(linkSpy).toHaveBeenCalledWith({ url: 'https://github.com/acme/widgets/issues/99' })
  })
})
