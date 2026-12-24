import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestConversationTab } from '../ChangeRequestConversationTab'
import { InspectorMarkdownContext } from '../inspector-markdown'
import { ChangeRequestMarkdown } from '../ChangeRequestMarkdown'

function renderMarkdown(text: string) {
  return <ChangeRequestMarkdown>{text}</ChangeRequestMarkdown>
}
import type { InspectorContext } from '../inspector-links'
import { answerReads, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

const CONTEXT: InspectorContext = {
  ownerKey: 'session-a',
  provider: 'github',
  terminal: null,
  onRecheck: () => undefined,
}

function comment(
  id: string,
  login: string,
  at: string,
  body: string,
  extra: Partial<ChangeRequestComment> = {},
) {
  const value: ChangeRequestComment = {
    id,
    kind: 'comment',
    author: { login },
    body,
    createdAt: at,
    editedAt: null,
    url: `https://github.com/o/r/pull/7#${id}`,
    ...extra,
  }
  return value
}

const replies = ['r1', 'r2', 'r3', 'r4', 'r5'].map((id, index) =>
  comment(id, 'mkoval', `2026-12-22T11:0${String(index)}:00Z`, `Reply ${id}`, {
    kind: 'review-comment',
  }),
)

const ACTIVITY: ChangeRequestActivity = {
  conversation: [
    comment(
      'c2',
      'mkoval',
      '2026-12-22T12:00:00Z',
      'Looks **good** ![diagram](https://x.test/a.png)',
    ),
    comment('c1', 'diegogbrisa', '2026-12-22T09:00:00Z', 'Opened from a Session.'),
    comment('v1', 'mkoval', '2026-12-22T13:00:00Z', '', {
      kind: 'review',
      reviewVerdict: 'approve',
    }),
    // GitHub's wrapper around line comments says nothing of its own.
    comment('v0', 'mkoval', '2026-12-22T10:30:00Z', '', {
      kind: 'review',
      reviewVerdict: 'comment',
    }),
  ],
  reviewThreads: [
    {
      id: 't1',
      path: 'src/worktree.ts',
      line: 212,
      side: 'right',
      resolved: true,
      outdated: false,
      comments: [comment('t1c', 'mkoval', '2026-12-22T10:00:00Z', 'Settled point')],
    },
    {
      id: 't2',
      path: 'src/stash.ts',
      line: 9,
      side: 'right',
      resolved: false,
      outdated: true,
      comments: replies,
    },
  ],
  timeline: [],
  truncated: false,
}

describe('the Conversation tab', () => {
  beforeEach(() => {
    resetInspectorApi()
    answerReads({ conversation: { ok: true, value: ACTIVITY } })
  })

  it('lists comments, reviews and threads oldest first, with resolved threads folded', async () => {
    const user = userEvent.setup()
    renderWithQueryClient(
      <InspectorMarkdownContext value={renderMarkdown}>
        <ChangeRequestConversationTab url={REQUEST_URL} context={CONTEXT} />
      </InspectorMarkdownContext>,
    )

    const entries = await screen.findAllByRole('article')
    expect(entries.map((entry) => entry.textContent?.slice(0, 24))).toEqual([
      expect.stringContaining('diegogbrisa'),
      expect.stringContaining('src/worktree.ts:212'),
      expect.stringContaining('src/stash.ts:9'),
      expect.stringContaining('mkoval'),
      expect.stringContaining('mkoval'),
    ])
    expect(screen.getByText('Approved')).toBeInTheDocument()
    expect(screen.getByText('good').tagName).toBe('STRONG')
    expect(screen.getByText('[Image: diagram]')).toBeInTheDocument()
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('3 comments · 2 threads, 1 unresolved')).toBeInTheDocument()

    const resolved = screen.getByRole('button', { name: /^src\/worktree\.ts:212/u })
    expect(resolved).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Settled point')).toBeNull()
    await user.click(resolved)
    expect(screen.getByText('Settled point')).toBeInTheDocument()

    expect(screen.getByText('Reply r1')).toBeInTheDocument()
    expect(screen.queryByText('Reply r2')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show 2 more replies' }))
    expect(screen.getByText('Reply r2')).toBeInTheDocument()
  })
})
