import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SafeMarkdownLink } from '@/shared/lib/markdown-link-components'

/*
 * A link preview that cannot load (an update swapped the hashed chunks) or that throws leaves the
 * chat standing and the link a plain link, and the log says why.
 */

const mocks = vi.hoisted(() => {
  const value: { broken: 'load' | 'render'; listLinkedChangeRequests: ReturnType<typeof vi.fn> } = {
    broken: 'load',
    listLinkedChangeRequests: vi.fn(),
  }
  return value
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    listLinkedChangeRequests: mocks.listLinkedChangeRequests,
  }),
}))

vi.mock('@/features/session-summary', () => ({
  loadSessionSummaryComponents: () =>
    mocks.broken === 'load'
      ? Promise.reject(new Error('Failed to fetch dynamically imported module'))
      : import('@/features/change-request-links/components'),
}))

vi.mock('@/queries/linked-change-requests', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/queries/linked-change-requests')>()),
  useSessionLinkedChangeRequests: () => {
    throw new Error('The preview broke.')
  },
}))

const LOADED = { timeout: 3000 }

/** The transcript with one request link, its scope loaded afresh: `lazy` keeps what it loaded. */
async function renderLink() {
  const { renderTranscript, LINKED_URL } = await import('./change-request-link-scope.test-utils')
  renderTranscript(
    <p>
      <SafeMarkdownLink href={LINKED_URL}>the request</SafeMarkdownLink>
    </p>,
  )
  return screen.getByRole('link', { name: 'the request' })
}

/** Whether each click the window saw was held (`true`) or let through to open the link. */
function recordClicks() {
  const held: boolean[] = []
  const record = (event: MouseEvent) => held.push(event.defaultPrevented)
  window.addEventListener('click', record)
  return { held, stop: () => window.removeEventListener('click', record) }
}

let warn = vi.fn()

beforeEach(() => {
  vi.resetModules()
  mocks.listLinkedChangeRequests.mockReset().mockResolvedValue([])
  warn = vi.fn()
  vi.spyOn(console, 'warn').mockImplementation(warn)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a request link whose preview is broken', () => {
  it('stays a plain link when its chunk does not load, and lets a held press through', async () => {
    mocks.broken = 'load'
    const clicks = recordClicks()
    const link = await renderLink()

    fireEvent.click(link, { button: 0 })

    // Held while the chunk loaded, then let through once it did not.
    await waitFor(() => expect(clicks.held).toEqual([true, false]), LOADED)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[change-request-links] Change request link previews did not load'),
    )
    fireEvent.click(link, { button: 0 })
    expect(clicks.held).toEqual([true, false, false])
    expect(screen.getByTestId('transcript-area')).toBeInTheDocument()
    clicks.stop()
  })

  it('stays a plain link when its preview throws, and the chat stays', async () => {
    mocks.broken = 'render'
    const clicks = recordClicks()
    const link = await renderLink()

    fireEvent.pointerOver(link)

    await waitFor(() => expect(link).toHaveAttribute('data-change-request-ready'), LOADED)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('A change request link preview failed to render'),
    )
    expect(screen.getByTestId('transcript-area')).toBeInTheDocument()
    fireEvent.click(link, { button: 0 })
    expect(clicks.held).toEqual([false])
    clicks.stop()
  })
})
