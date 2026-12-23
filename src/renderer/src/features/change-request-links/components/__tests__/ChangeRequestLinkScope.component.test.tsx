import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { linkedChangeRequestKey } from '@shared/utils/change-request-url'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRendererQueryClient } from '@/queries/query-client'
import { SafeMarkdownLink } from '@/shared/lib/markdown-link-components'
import { useUIStore } from '@/shell/ui-store'
import { ChangeRequestLinkScope } from '../ChangeRequestLinkScope'

const mocks = vi.hoisted(() => ({
  listLinkedChangeRequests: vi.fn(),
  linkChangeRequest: vi.fn(),
  unlinkChangeRequest: vi.fn(),
  openChangeRequestAtDestination: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listLinkedChangeRequests: mocks.listLinkedChangeRequests,
    linkChangeRequest: mocks.linkChangeRequest,
    unlinkChangeRequest: mocks.unlinkChangeRequest,
  }),
}))

// The Session Summary's own opener, whose destination rule its tests cover.
// The previews load with the Session Summary's components; only their opener is a stand-in here.
vi.mock('@/features/session-summary/components', async () => ({
  ...(await import('@/features/change-request-links/components')),
  openChangeRequestAtDestination: mocks.openChangeRequestAtDestination,
}))

const SESSION = SessionId('session-1')
const LINKED_URL = 'https://github.com/acme/app/pull/12'
const OTHER_URL = 'https://github.com/acme/app/pull/13'
const IDENTITY = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
  number: 12,
  url: LINKED_URL,
} as const

const LINK: LinkedChangeRequest = {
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

function renderTranscript(sessionId: SessionId | null = SESSION) {
  const openInInspector = vi.fn()
  render(
    <QueryClientProvider client={createRendererQueryClient()}>
      <ChangeRequestLinkScope
        sessionId={sessionId}
        projectPath="/repo"
        openInInspector={openInInspector}
      >
        <p>
          <SafeMarkdownLink href={LINKED_URL}>the linked one</SafeMarkdownLink>{' '}
          <SafeMarkdownLink href={OTHER_URL}>another one</SafeMarkdownLink>{' '}
          <SafeMarkdownLink href="https://example.com/docs">docs</SafeMarkdownLink>
        </p>
      </ChangeRequestLinkScope>
    </QueryClientProvider>,
  )
  return { openInInspector }
}

function link(name: string) {
  return screen.getByRole('link', { name })
}

beforeEach(() => {
  mocks.listLinkedChangeRequests.mockReset().mockResolvedValue([LINK])
  mocks.linkChangeRequest.mockReset()
  mocks.unlinkChangeRequest.mockReset()
  mocks.openChangeRequestAtDestination.mockReset().mockResolvedValue(undefined)
  useUIStore.setState(useUIStore.getInitialState())
})

afterEach(cleanup)

describe('request links in the transcript', () => {
  it('marks pull request links only', () => {
    renderTranscript()

    expect(link('the linked one').dataset.changeRequestLink).toBe('true')
    expect(link('docs').dataset.changeRequestLink).toBeUndefined()
  })

  it('previews a linked request on keyboard focus with its state, checks and review', async () => {
    renderTranscript()

    act(() => link('the linked one').focus())

    const card = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    expect(card.textContent).toContain('acme/app')
    expect(card.textContent).toContain('#12')
    expect(card.textContent).toContain('Fix login redirect')
    expect(card.textContent).toContain('1 of 4 checks failed: lint')
    expect(card.textContent).toContain('Approved')
    expect(link('the linked one').getAttribute('aria-describedby')).toBe(card.id)
  })

  it('previews any other request only from its address', async () => {
    renderTranscript()

    act(() => link('another one').focus())

    const card = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    expect(card.textContent).toContain('acme/app')
    expect(card.textContent).toContain('#13')
    expect(card.textContent).toContain('Not linked to this session.')
  })

  it('links a request to the Session from its right-click menu', async () => {
    mocks.linkChangeRequest.mockResolvedValue({ status: 'linked', link: LINK })
    renderTranscript()

    fireEvent.contextMenu(link('another one'), { clientX: 10, clientY: 20 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Link to session' }))

    await waitFor(() =>
      expect(mocks.linkChangeRequest).toHaveBeenCalledWith(SESSION, { url: OTHER_URL }),
    )
  })

  it('shows the Host’s refusal of an unlink as an error toast', async () => {
    mocks.unlinkChangeRequest.mockRejectedValue(new Error('Session Host unreachable'))
    renderTranscript()

    fireEvent.contextMenu(link('the linked one'), { clientX: 10, clientY: 20 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unlink from session' }))

    await waitFor(() => expect(useUIStore.getState().toastData?.variant).toBe('error'))
  })

  it('opens a linked request where the Session Summary opens it, on a plain click', async () => {
    const { openInInspector } = renderTranscript()
    act(() => link('the linked one').focus())
    // The card says the Session links it once the Session's links are read.
    await screen.findByText('Fix login redirect', {}, { timeout: 2000 })

    fireEvent.click(link('the linked one'), { button: 0 })

    await waitFor(() =>
      expect(mocks.openChangeRequestAtDestination).toHaveBeenCalledWith({
        url: LINKED_URL,
        projectPath: '/repo',
        ownerKey: SESSION,
        openInInspector,
      }),
    )
  })

  it('leaves a modified click to the browser', async () => {
    renderTranscript()
    act(() => link('the linked one').focus())
    await screen.findByText('Fix login redirect', {}, { timeout: 2000 })

    const followed = fireEvent.click(link('the linked one'), { button: 0, metaKey: true })

    expect(followed).toBe(true)
    expect(mocks.openChangeRequestAtDestination).not.toHaveBeenCalled()
  })

  it('leaves the browser menu alone on a draft that is not a Session yet', () => {
    renderTranscript(null)

    const shown = fireEvent.contextMenu(link('the linked one'))

    expect(shown).toBe(true)
  })
})
