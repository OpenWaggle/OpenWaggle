import { SessionId } from '@shared/types/brand'
import type { LinkedIssue, LinkedIssueGlyph } from '@shared/types/linked-issue'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { useSidebarChangeRequestStore } from '@/features/sidebar/state'
import { useChangeRequestMentions } from '../../hooks/useChangeRequestMentions'
import { changeRequestMentionItems } from '../../lib/change-request-mention-items'
import { ChangeRequestMentionList } from '../ChangeRequestMentionList'
import { IssuePreviewCard } from '../IssuePreviewCard'
import { SessionChangeRequestCard } from '../SessionChangeRequestCard'
import { SessionChangeRequestGlyph } from '../SessionChangeRequestGlyph'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    onSessionHostEvent: vi.fn(() => () => undefined),
    onSessionHostResyncRequired: vi.fn(() => () => undefined),
    listLinkedChangeRequests: vi.fn(async () => []),
    listLinkedIssues: vi.fn(async () => []),
    listChangeRequests: vi.fn(async () => ({ ok: true, changeRequests: [] })),
    listHostIssues: vi.fn(async () => ({
      hosts: [
        {
          tracker: 'github',
          host: 'github.com',
          scope: 'host',
          capabilities: null,
          outcome: {
            ok: true,
            value: {
              items: [
                {
                  tracker: 'github',
                  host: 'github.com',
                  repository: 'acme/widgets',
                  number: 41,
                  url: 'https://github.com/acme/widgets/issues/41',
                  title: 'Current repo issue',
                  state: 'open',
                  stateReason: null,
                  author: { login: 'mona', name: 'Mona', avatarUrl: null },
                  assignees: [],
                  labels: [],
                  commentCount: 0,
                  createdAt: '2026-12-01T00:00:00Z',
                  updatedAt: '2026-12-03T00:00:00Z',
                  closedAt: null,
                  projectPath: '/repo',
                },
                {
                  tracker: 'github',
                  host: 'github.com',
                  repository: 'acme/other',
                  number: 99,
                  url: 'https://github.com/acme/other/issues/99',
                  title: 'Unrelated repo issue',
                  state: 'open',
                  stateReason: null,
                  author: { login: 'mona', name: 'Mona', avatarUrl: null },
                  assignees: [],
                  labels: [],
                  commentCount: 0,
                  createdAt: '2026-12-01T00:00:00Z',
                  updatedAt: '2026-12-02T00:00:00Z',
                  closedAt: null,
                  projectPath: '/other-repo',
                },
              ],
              nextCursor: null,
            },
          },
        },
      ],
      projects: [],
    })),
    readIssue: vi.fn(async () => ({
      section: 'detail',
      outcome: {
        ok: true,
        value: {
          detail: {
            tracker: 'github',
            host: 'github.com',
            repository: 'acme/widgets',
            number: 42,
            url: 'https://github.com/acme/widgets/issues/42',
            title: 'Live issue preview title',
            state: 'open',
            stateReason: null,
            author: { login: 'mona', name: 'Mona', avatarUrl: null },
            assignees: [],
            labels: [{ name: 'bug', color: 'ff0000', description: null }],
            commentCount: 4,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-02T00:00:00Z',
            closedAt: null,
            body: 'Body',
            reactions: [],
            locked: false,
          },
          permissions: null,
          capabilities: {},
          projectPath: null,
        },
      },
    })),
    copyToClipboard: vi.fn(),
  }),
}))

const SESSION = SessionId('session-1')

const SAMPLE_ISSUE_GLYPH: LinkedIssueGlyph = {
  key: 'issue:github.com/acme/widgets#42',
  url: 'https://github.com/acme/widgets/issues/42',
  tracker: 'github',
  repository: 'acme/widgets',
  number: 42,
  title: 'Improve sidebar issue links',
  state: 'open',
  stateReason: null,
  commentCount: 2,
}

const SAMPLE_LINKED_ISSUE: LinkedIssue = {
  sessionId: SESSION,
  key: SAMPLE_ISSUE_GLYPH.key,
  identity: {
    tracker: 'github',
    host: 'github.com',
    owner: 'acme',
    repository: 'widgets',
    number: 42,
    url: SAMPLE_ISSUE_GLYPH.url,
  },
  source: 'person',
  linkedAt: 1_000,
  watch: null,
  snapshot: {
    title: 'Improve sidebar issue links',
    state: 'open',
    stateReason: null,
    labels: [{ name: 'ui', color: '00aa00' }],
    commentCount: 2,
    updatedAt: 2_000,
    readAt: 2_000,
  },
}

function renderWithQuery(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

function MentionProbe({ projectPath }: { readonly projectPath: string }) {
  const { items, status } = useChangeRequestMentions(projectPath, SESSION, true)
  return (
    <div data-status={status.kind}>
      {items.map((item) => (
        <span key={item.key}>{item.title}</span>
      ))}
    </div>
  )
}

describe('linked issues UI components', () => {
  it('renders linked issues in the Session hover card and wires open/copy actions', () => {
    const open = vi.fn(async () => undefined)
    const copy = vi.fn()
    useSidebarChangeRequestStore.setState({
      host: { openInApp: open, copyLink: copy, showError: vi.fn() },
    })
    renderWithQuery(
      <SessionChangeRequestCard
        row={null}
        issueRow={{
          sessionId: SESSION,
          issues: [SAMPLE_ISSUE_GLYPH],
          mainKey: SAMPLE_ISSUE_GLYPH.key,
        }}
        projectPath={null}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('Improve sidebar issue links')).toBeTruthy()
    expect(screen.getByText('acme/widgets #42')).toBeTruthy()
    expect(screen.getByText('Open')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to #42' }))
    expect(copy).toHaveBeenCalledWith(SAMPLE_ISSUE_GLYPH.url)
  })

  it('offers linked and repository issues alongside pull requests in # composer mentions', () => {
    const onSelect = vi.fn()
    const items = changeRequestMentionItems([], [], [SAMPLE_LINKED_ISSUE], [])
    expect(items).toHaveLength(1)
    expect(items[0]?.kind).toBe('issue')

    render(
      <ChangeRequestMentionList
        list={{ items, status: { kind: 'ready' }, provider: 'github', query: '' }}
        highlightIndex={0}
        position={{ top: 0, left: 0 }}
        Panel={({ children }) => <div>{children}</div>}
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByText('#42')).toBeTruthy()
    expect(screen.getByText('Improve sidebar issue links')).toBeTruthy()
    expect(screen.getByText('Linked')).toBeTruthy()
    fireEvent.mouseDown(screen.getByText('Improve sidebar issue links'))
    expect(onSelect).toHaveBeenCalledWith(items[0])
  })

  it('renders transcript issue link preview card with live detail, labels, author, and comments', async () => {
    renderWithQuery(
      <IssuePreviewCard
        identity={SAMPLE_LINKED_ISSUE.identity}
        linkedIssue={SAMPLE_LINKED_ISSUE}
        canLink
      />,
    )
    expect(await screen.findByText('Live issue preview title')).toBeTruthy()
    expect(screen.getByText('bug')).toBeTruthy()
    expect(screen.getByText('mona')).toBeTruthy()
    expect(screen.getByText('4 comments')).toBeTruthy()
  })

  it('uses review and neutral colour tokens rather than accent for closed issues', () => {
    const completedGlyph: LinkedIssueGlyph = {
      ...SAMPLE_ISSUE_GLYPH,
      key: 'issue:github.com/acme/widgets#43',
      number: 43,
      title: 'Completed issue',
      state: 'closed',
      stateReason: 'completed',
    }
    const notPlannedGlyph: LinkedIssueGlyph = {
      ...SAMPLE_ISSUE_GLYPH,
      key: 'issue:github.com/acme/widgets#44',
      number: 44,
      title: 'Not planned issue',
      state: 'closed',
      stateReason: 'not-planned',
    }

    const { container } = renderWithQuery(
      <div>
        <SessionChangeRequestGlyph
          row={null}
          issueRow={{
            sessionId: SESSION,
            issues: [completedGlyph],
            mainKey: completedGlyph.key,
          }}
          detailed
          projectPath={null}
        />
        <SessionChangeRequestCard
          row={null}
          issueRow={{
            sessionId: SESSION,
            issues: [completedGlyph, notPlannedGlyph],
            mainKey: completedGlyph.key,
          }}
          projectPath={null}
          onClose={vi.fn()}
        />
      </div>,
    )

    const closedLabels = screen.getAllByText('Closed')
    expect(closedLabels[0]?.className).toContain('text-review')
    expect(closedLabels[1]?.className).toContain('text-neutral')
    for (const label of closedLabels) {
      expect(label.className).not.toContain('text-accent')
    }
    const glyphIcon = container.querySelector('[data-qa="sidebar-row-issue"] span')
    expect(glyphIcon?.className).toContain('text-review')
  })

  it('excludes issues belonging to unrelated project paths from # composer mentions', async () => {
    renderWithQuery(<MentionProbe projectPath="/repo" />)
    expect(await screen.findByText('Current repo issue')).toBeTruthy()
    expect(screen.queryByText('Unrelated repo issue')).toBeNull()
  })
})
