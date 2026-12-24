import type { SessionId } from '@shared/types/brand'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SafeMarkdownLink } from '@/shared/lib/markdown-link-components'
import { useUIStore } from '@/shell/ui-store'
import {
  LINK,
  LINKED_URL,
  link,
  OTHER_URL,
  renderTranscript,
  SESSION,
} from './change-request-link-scope.test-utils'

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

function renderLinks(sessionId: SessionId | null = SESSION) {
  return renderTranscript(
    <p>
      <SafeMarkdownLink href={LINKED_URL}>the linked one</SafeMarkdownLink>{' '}
      <SafeMarkdownLink href={OTHER_URL}>another one</SafeMarkdownLink>{' '}
      <SafeMarkdownLink href="https://example.com/docs">docs</SafeMarkdownLink>
    </p>,
    sessionId,
  )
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
    renderLinks()

    expect(link('the linked one').dataset.changeRequestLink).toBe('true')
    expect(link('docs').dataset.changeRequestLink).toBeUndefined()
  })

  it('previews a linked request on keyboard focus with its state, checks and review', async () => {
    renderLinks()

    act(() => link('the linked one').focus())

    const card = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    expect(card.textContent).toContain('acme/app')
    expect(card.textContent).toContain('#12')
    expect(card.textContent).toContain('Fix login redirect')
    expect(card.textContent).toContain('1 of 4 checks failed: lint')
    expect(card.textContent).toContain('Approved')
    expect(link('the linked one').getAttribute('aria-describedby')).toBe(card.id)
  })

  it('says nothing of the failed checks of a merged request', async () => {
    const snapshot = LINK.snapshot === null ? null : { ...LINK.snapshot, state: 'merged' as const }
    mocks.listLinkedChangeRequests.mockResolvedValue([{ ...LINK, snapshot }])
    renderLinks()

    act(() => link('the linked one').focus())

    const card = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    expect(card.textContent).toContain('Merged')
    expect(card.textContent).not.toContain('failed')
  })

  it('previews any other request only from its address', async () => {
    renderLinks()

    act(() => link('another one').focus())

    const card = await screen.findByRole('tooltip', {}, { timeout: 2000 })
    expect(card.textContent).toContain('acme/app')
    expect(card.textContent).toContain('#13')
    expect(card.textContent).toContain('Not linked to this session.')
  })

  it('links a request to the Session from its right-click menu', async () => {
    mocks.linkChangeRequest.mockResolvedValue({ status: 'linked', link: LINK })
    renderLinks()

    fireEvent.contextMenu(link('another one'), { clientX: 10, clientY: 20 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Link to session' }))

    await waitFor(() =>
      expect(mocks.linkChangeRequest).toHaveBeenCalledWith(SESSION, { url: OTHER_URL }),
    )
  })

  it('shows the Host’s refusal of an unlink as an error toast', async () => {
    mocks.unlinkChangeRequest.mockRejectedValue(new Error('Session Host unreachable'))
    renderLinks()

    fireEvent.contextMenu(link('the linked one'), { clientX: 10, clientY: 20 })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unlink from session' }))

    await waitFor(() => expect(useUIStore.getState().toastData?.variant).toBe('error'))
  })

  it('opens a linked request where the Session Summary opens it, on a plain click', async () => {
    const { openInInspector } = renderLinks()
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
    renderLinks()
    act(() => link('the linked one').focus())
    await screen.findByText('Fix login redirect', {}, { timeout: 2000 })

    const followed = fireEvent.click(link('the linked one'), { button: 0, metaKey: true })

    expect(followed).toBe(true)
    expect(mocks.openChangeRequestAtDestination).not.toHaveBeenCalled()
  })

  it('leaves the browser menu alone on a draft that is not a Session yet', () => {
    renderLinks(null)

    const shown = fireEvent.contextMenu(link('the linked one'))

    expect(shown).toBe(true)
  })
})
