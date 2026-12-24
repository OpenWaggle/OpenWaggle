import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { linkedChangeRequestKey } from '@shared/utils/change-request-url'
import { QueryClientProvider } from '@tanstack/react-query'
import { type RenderResult, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { type Mock, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { useChangeRequestLinkScope } from '../ChangeRequestLinkScope'

export const SESSION = SessionId('session-1')
export const LINKED_URL = 'https://github.com/acme/app/pull/12'
export const OTHER_URL = 'https://github.com/acme/app/pull/13'

const IDENTITY = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
  number: 12,
  url: LINKED_URL,
} as const

export const LINK: LinkedChangeRequest = {
  sessionId: SESSION,
  key: linkedChangeRequestKey(IDENTITY),
  identity: IDENTITY,
  source: 'person',
  linkedAt: 1,
  snapshot: {
    title: 'Fix login redirect',
    state: 'open',
    headRef: 'fix-login',
    baseRef: 'main',
    checks: { passed: 3, failed: 1, pending: 0, failedNames: ['lint'] },
    reviewDecision: 'approved',
    unresolvedCommentCount: 0,
    updatedAt: 1,
    readAt: 2,
  },
  watch: null,
}

/** The transcript area as `ChatPanel` draws it: the scope's listeners on its own element. */
function TranscriptArea({
  sessionId,
  openInInspector,
  children,
}: {
  readonly sessionId: SessionId | null
  readonly openInInspector: (url: string) => void
  readonly children: ReactNode
}) {
  const links = useChangeRequestLinkScope({ sessionId, projectPath: '/repo', openInInspector })
  return (
    <div data-testid="transcript-area" {...links.listeners}>
      {children}
      {links.preview}
    </div>
  )
}

interface RenderedTranscript extends RenderResult {
  readonly openInInspector: Mock<(url: string) => void>
  /** Draws other content in the same transcript area, as a finished reply's new Markdown is. */
  readonly replaceContent: (children: ReactNode) => void
}

export function renderTranscript(children: ReactNode, sessionId: SessionId | null = SESSION) {
  const openInInspector = vi.fn<(url: string) => void>()
  const queryClient = createRendererQueryClient()
  const area = (content: ReactNode) => (
    <QueryClientProvider client={queryClient}>
      <TranscriptArea sessionId={sessionId} openInInspector={openInInspector}>
        {content}
      </TranscriptArea>
    </QueryClientProvider>
  )
  const view = render(area(children))
  const rendered: RenderedTranscript = {
    ...view,
    openInInspector,
    replaceContent: (content) => view.rerender(area(content)),
  }
  return rendered
}

export function link(name: string) {
  return screen.getByRole('link', { name })
}
