import type {
  ChangeRequestActivity,
  ChangeRequestComment,
} from '@shared/types/change-request-conversation'
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { ChangeRequestConversationTab } from '../ChangeRequestConversationTab'
import { ChangeRequestMarkdown } from '../ChangeRequestMarkdown'
import type { InspectorContext } from '../inspector-links'
import { InspectorMarkdownContext } from '../inspector-markdown'
import { answerReads, REQUEST_URL, resetInspectorApi } from './inspector-fixtures'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('./inspector-fixtures')).inspectorApi,
}))

/*
 * Anyone who can reach the request can write a comment, so its text is hostile until shown safe:
 * the tab renders it through the same Markdown the inspector's loader passes in.
 */

const CONTEXT: InspectorContext = {
  ownerKey: 'session-a',
  provider: 'github',
  terminal: null,
  onRecheck: () => undefined,
}

function comment(id: string, body: string, createdAt = '2026-12-22T09:00:00Z') {
  const value: ChangeRequestComment = {
    id,
    kind: 'comment',
    author: { login: 'stranger' },
    body,
    createdAt,
    editedAt: null,
    url: null,
  }
  return value
}

function activity(conversation: ChangeRequestComment[]) {
  const value: ChangeRequestActivity = {
    conversation,
    reviewThreads: [],
    timeline: [],
    truncated: false,
  }
  return value
}

function showConversation() {
  return renderWithQueryClient(
    <InspectorMarkdownContext
      value={(text) => <ChangeRequestMarkdown>{text}</ChangeRequestMarkdown>}
    >
      <ChangeRequestConversationTab url={REQUEST_URL} context={CONTEXT} />
    </InspectorMarkdownContext>,
  )
}

describe('the Conversation tab with comments it cannot trust', () => {
  beforeEach(() => {
    resetInspectorApi()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('runs no script, loads no image or style, and keeps no javascript: link', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    answerReads({
      conversation: {
        ok: true,
        value: activity([
          comment('c1', 'Before <script>window.__owPwned = true</script> after'),
          comment('c2', '<img src=x onerror="window.__owPwned = true"> inline image'),
          comment(
            'c3',
            '<a href="javascript:alert(1)">raw link</a> and [md link](javascript:alert(1))',
          ),
          comment('c4', 'Pixel ![x](https://tracker.example/pixel) here'),
          comment('c5', '<style>body { display: none }</style> styled'),
        ]),
      },
    })
    const { container } = showConversation()

    expect(await screen.findByText('[Image: x]')).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(5)
    expect(container.querySelector('script, img, style, iframe')).toBeNull()
    const hrefs = [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
    expect(hrefs.filter((href) => href?.trim().toLowerCase().startsWith('javascript:'))).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    expect(Reflect.get(window, '__owPwned')).toBeUndefined()
  })

  it('names an empty or unreadable date "Unknown time" and still shows the comment', async () => {
    answerReads({
      conversation: {
        ok: true,
        value: activity([comment('c1', 'No date here', ''), comment('c2', 'Bad date', 'soon')]),
      },
    })
    showConversation()

    expect(await screen.findByText('No date here')).toBeInTheDocument()
    expect(screen.getByText('Bad date')).toBeInTheDocument()
    const times = screen.getAllByText('Unknown time')
    expect(times).toHaveLength(2)
    for (const time of times) expect(time).not.toHaveAttribute('datetime')
  })
})
