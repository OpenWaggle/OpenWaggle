import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasEnabledEscapeHandler } from '@/shared/hooks/useEscapeHotkey'
import { SafeMarkdownLink } from '@/shared/lib/markdown-link-components'
import {
  LINK,
  LINKED_URL,
  link,
  OTHER_URL,
  renderTranscript,
} from './change-request-link-scope.test-utils'

const mocks = vi.hoisted(() => ({
  listLinkedChangeRequests: vi.fn(),
  openChangeRequestAtDestination: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listLinkedChangeRequests: mocks.listLinkedChangeRequests,
  }),
}))

vi.mock('@/features/session-summary/components', async () => ({
  ...(await import('@/features/change-request-links/components')),
  openChangeRequestAtDestination: mocks.openChangeRequestAtDestination,
}))

const LOADED = { timeout: 3000 }
const EVIL_URL = 'https://github.com.evil.example/acme/app/pull/12'

function renderLinks() {
  return renderTranscript(
    <p>
      <SafeMarkdownLink href={LINKED_URL}>the linked one</SafeMarkdownLink>{' '}
      <SafeMarkdownLink href={OTHER_URL}>another one</SafeMarkdownLink>
    </p>,
  )
}

beforeEach(() => {
  mocks.listLinkedChangeRequests.mockReset().mockResolvedValue([LINK])
  mocks.openChangeRequestAtDestination.mockReset().mockResolvedValue(undefined)
})

afterEach(cleanup)

describe('request links the person reaches', () => {
  it('opens a linked request pressed before its preview loaded, once it has', async () => {
    const { openInInspector } = renderLinks()

    // No pointer or focus first: the press is the first the transcript hears of this link.
    const followed = fireEvent.click(link('the linked one'), { button: 0 })

    expect(followed).toBe(false)
    await waitFor(
      () =>
        expect(mocks.openChangeRequestAtDestination).toHaveBeenCalledWith({
          url: LINKED_URL,
          projectPath: '/repo',
          ownerKey: 'session-1',
          openInInspector,
        }),
      LOADED,
    )
  })

  it('lets a held press on a request the Session does not link go to the browser', async () => {
    const pressed: boolean[] = []
    const record = (event: MouseEvent) => pressed.push(event.defaultPrevented)
    window.addEventListener('click', record)
    renderLinks()

    fireEvent.click(link('another one'), { button: 0 })

    await waitFor(() => expect(pressed).toEqual([true, false]), LOADED)
    expect(mocks.openChangeRequestAtDestination).not.toHaveBeenCalled()
    window.removeEventListener('click', record)
  })

  it('closes the card on a click, though the link keeps focus', async () => {
    renderLinks()
    act(() => link('the linked one').focus())
    await screen.findByText('Fix login redirect', {}, LOADED)

    fireEvent.click(link('the linked one'), { button: 0 })

    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    expect(document.activeElement).toBe(link('the linked one'))
  })

  it('drops the card of a link a finished reply replaced', async () => {
    const { replaceContent } = renderLinks()
    // Under the pointer, not focused: removing a focused link blurs it, which closes the card too.
    fireEvent.pointerOver(link('the linked one'))
    await waitFor(
      () => expect(link('the linked one')).toHaveAttribute('data-change-request-ready'),
      LOADED,
    )
    fireEvent.pointerEnter(link('the linked one'))
    await screen.findByRole('tooltip', {}, LOADED)

    // A streamed reply that finishes draws its Markdown again: the old anchor leaves the DOM.
    replaceContent(<p key="final">The reply, final</p>)

    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })

  it('names the host of a lookalike request, and neither claims nor promises a reader', async () => {
    renderTranscript(<SafeMarkdownLink href={EVIL_URL}>the lookalike</SafeMarkdownLink>)

    act(() => link('the lookalike').focus())

    const card = await screen.findByRole('tooltip', {}, LOADED)
    expect(card.textContent).toContain('github.com.evil.example/acme/app')
    expect(card.textContent).toContain('Not linked to this session. Right-click to link it.')
    expect(card.textContent).not.toContain('cannot read')
    expect(card.textContent).not.toContain('follow its checks')
    // A request's glyph with no state: nothing says what this host is.
    expect(card.querySelector('.lucide-git-pull-request.text-text-tertiary')).not.toBeNull()
    expect(card.textContent).not.toMatch(/\b(Open|Draft|Merged|Closed)\b/u)
  })

  // Settings may name a GitHub Enterprise host the window does not know: only the Host can say.
  it('does not say a request on a host this window does not know cannot be read', async () => {
    const enterprise = 'https://github.acme.com/acme/app/pull/12'
    renderTranscript(<SafeMarkdownLink href={enterprise}>the enterprise one</SafeMarkdownLink>)

    act(() => link('the enterprise one').focus())

    const card = await screen.findByRole('tooltip', {}, LOADED)
    expect(card.textContent).toContain('github.acme.com/acme/app#12')
    expect(card.textContent).toContain('Not linked to this session. Right-click to link it.')
    expect(card.textContent).not.toContain('cannot read')
  })

  it('answers a held press though the pointer reached another link before it could', async () => {
    const { openInInspector } = renderLinks()

    fireEvent.click(link('the linked one'), { button: 0 })
    // On its way elsewhere, before the preview's code arrived.
    fireEvent.pointerOver(link('another one'))

    await waitFor(
      () =>
        expect(mocks.openChangeRequestAtDestination).toHaveBeenCalledWith(
          expect.objectContaining({ url: LINKED_URL, openInInspector }),
        ),
      LOADED,
    )
  })

  it('leaves Escape to the Composer when the pointer opened the card', async () => {
    renderLinks()

    fireEvent.pointerOver(link('another one'))
    // Its preview loaded and took the link: a resting pointer opens the card now.
    await waitFor(
      () => expect(link('another one')).toHaveAttribute('data-change-request-ready'),
      LOADED,
    )
    fireEvent.pointerEnter(link('another one'))
    await screen.findByRole('tooltip', {}, LOADED)

    expect(hasEnabledEscapeHandler()).toBe(false)
  })
})
