import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { linkedChangeRequestKey } from '@shared/utils/change-request-url'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChangeRequestLinkScope } from '@/features/change-request-links'
import { createRendererQueryClient } from '@/queries/query-client'
import { UserMessageBubble } from '../UserMessageBubble'

/*
 * What a request address does in the transcript depends on where it is written: in prose it is a
 * link with a preview and a menu, the person's own message included; in code it is text.
 */

const SESSION = SessionId('session-1')
const URL = 'https://github.com/acme/app/pull/12'
const IDENTITY = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
  number: 12,
  url: URL,
} as const
const LINK: LinkedChangeRequest = {
  sessionId: SESSION,
  key: linkedChangeRequestKey(IDENTITY),
  identity: IDENTITY,
  source: 'person',
  linkedAt: 1,
  snapshot: null,
  watch: null,
}

const { listLinkedChangeRequests } = vi.hoisted(() => ({ listLinkedChangeRequests: vi.fn() }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listLinkedChangeRequests,
    copyToClipboard: vi.fn(),
  }),
}))

vi.mock('@/features/workspace-files/hooks', () => ({ useOpenWorkspaceFile: () => vi.fn() }))

// The message draws its images through the Summary; none here. Its components are the previews'.
vi.mock('@/features/session-summary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/session-summary')>()),
  SessionMessageImages: () => null,
  useSessionMessageImageResources: () => [],
}))

vi.mock(
  '@/features/session-summary/components',
  () => import('@/features/change-request-links/components'),
)

function TranscriptArea({ children }: { readonly children: ReactNode }) {
  const links = useChangeRequestLinkScope({
    sessionId: SESSION,
    projectPath: '/repo',
    openInInspector: vi.fn(),
  })
  return (
    <div {...links.listeners}>
      {children}
      {links.preview}
    </div>
  )
}

function renderPersonMessage(content: string) {
  const message: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', content }] }
  return render(
    <QueryClientProvider client={createRendererQueryClient()}>
      <TranscriptArea>
        <UserMessageBubble message={message} />
      </TranscriptArea>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  listLinkedChangeRequests.mockReset().mockResolvedValue([LINK])
})

afterEach(cleanup)

describe('a request address in the person’s own message', () => {
  it('previews and offers its menu in prose, and is plain text in code', async () => {
    const { container } = renderPersonMessage(
      [
        `Please look at ${URL}`,
        '',
        '`https://github.com/acme/app/pull/13`',
        '',
        '```',
        'https://github.com/acme/app/pull/14',
        '```',
      ].join('\n'),
    )

    // Only the prose address is a link; code is never linked, so it gets no card and no menu.
    expect(screen.getAllByRole('link').map((anchor) => anchor.getAttribute('href'))).toEqual([URL])
    const codes = [...container.querySelectorAll('code')]
    expect(codes.map((code) => code.textContent?.trim())).toEqual([
      'https://github.com/acme/app/pull/13',
      'https://github.com/acme/app/pull/14',
    ])
    for (const code of codes) {
      fireEvent.pointerOver(code)
      expect(fireEvent.contextMenu(code)).toBe(true)
    }
    expect(screen.queryByRole('menu')).toBeNull()

    const link = screen.getByRole('link', { name: URL })
    act(() => link.focus())
    const card = await screen.findByRole('tooltip', {}, { timeout: 3000 })
    expect(card.textContent).toContain('acme/app')
    fireEvent.contextMenu(link, { clientX: 10, clientY: 20 })
    expect(await screen.findByRole('menuitem', { name: 'Unlink from session' })).toBeVisible()
  })
})
