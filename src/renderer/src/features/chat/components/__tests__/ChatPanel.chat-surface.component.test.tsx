import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state'
import { usePreferencesStore } from '@/features/settings/state'
import { ChatPanelContent } from '../ChatPanel'
import { createSections } from './ChatPanel.test-utils'

/*
 * `docs/specs/session-pop-out.md`, "The chat surface at small sizes": the chat surface lays itself
 * out on its own, in a plain container with no window or pop-out shell around it, as a phone
 * screen would hold it later.
 */
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    activateSessionResourceOwner: vi.fn(),
    getSettings: vi.fn().mockResolvedValue({}),
    getProviderModels: vi.fn().mockResolvedValue([]),
    getProjectPreferences: vi.fn().mockResolvedValue({}),
    getGitStatus: vi.fn().mockResolvedValue(null),
    listGitBranches: vi.fn().mockResolvedValue({ currentBranch: 'main', branches: [] }),
    onGitWorkingTreeChanged: vi.fn(() => () => undefined),
    onWaggleEvent: vi.fn(() => () => undefined),
    onWaggleTurnEvent: vi.fn(() => () => undefined),
  }),
}))

const FOLLOWS = Node.DOCUMENT_POSITION_FOLLOWING
const PHONE = { width: 320, height: 568 }
const LANDSCAPE_PHONE = { width: 568, height: 320 }
const ROOMY = { width: 750, height: 740 }
/** A chat height under the 40rem cap, still past the short chat's 30rem. */
const SHRUNK_HEIGHT = 600

/** What each observer watches, so only the chat surface's is told it was resized. */
const surfaceObservers: (() => void)[] = []

afterEach(() => {
  surfaceObservers.length = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.documentElement.style.fontSize = ''
})

function renderSurface() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ChatPanelContent sections={createSections()} />
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: { ...DEFAULT_SETTINGS, selectedModel: SupportedModelId('openai/gpt-5') },
    isLoaded: true,
  })
})

describe('the chat surface in a plain container', () => {
  it('holds the transcript, one dock, then the composer', () => {
    const { container, queryClient } = renderSurface()

    const surface = container.querySelector('[data-chat-panel-main]')
    // The transcript's area keeps three lines at least (4.5rem): the dock, which scrolls, gives way
    // first. In a roomy chat too: there an opened question over an opened queue left it 49px at
    // 560 x 700 and 110% with touch (the layout matrix).
    const transcript = surface?.querySelector(':scope > .min-h-18')
    // Except for a card the user opened in a short chat, which comes before those three lines, and
    // gives them back while the keyboard is in the area it marks (`globals.css`).
    expect(transcript).toHaveAttribute('data-chat-transcript-area')
    const docks = surface?.querySelectorAll('[data-chat-dock]') ?? []
    const composer = screen.getByTestId('composer-toolbar')
    expect(transcript).toBeTruthy()
    expect(docks).toHaveLength(1)
    const [dock] = docks
    // Reversed: an opened card grows upward, its Hide where its line's toggle was.
    expect(dock).toHaveClass('flex', 'flex-col-reverse', 'min-h-0', 'overflow-y-auto')
    expect(dock?.parentElement).toHaveClass('flex', 'min-h-0', 'flex-col')
    expect(dock?.nextElementSibling).toHaveClass('shrink-0')
    expect(dock?.nextElementSibling).toContainElement(composer)
    expect(dock && transcript ? transcript.compareDocumentPosition(dock) & FOLLOWS : 0).toBe(
      FOLLOWS,
    )
    expect(dock ? dock.compareDocumentPosition(composer) & FOLLOWS : 0).toBe(FOLLOWS)
    queryClient.clear()
  })

  it('takes request links from the transcript area itself, with no element of its own', () => {
    const { container, queryClient } = renderSurface()
    const area = container.querySelector('[data-chat-transcript-area]')
    // A request link as the transcript's Markdown draws one.
    const link = document.createElement('a')
    link.href = 'https://github.com/OpenWaggle/OpenWaggle/pull/702'
    link.dataset.changeRequestLink = 'true'
    area?.append(link)

    // Pressed before its preview loaded: the area holds the press for it.
    const press = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    act(() => {
      link.dispatchEvent(press)
    })

    expect(press.defaultPrevented).toBe(true)
    queryClient.clear()
  })
})

/*
 * The `chat-*` classes key on marks the measured size sets, not on container queries (Chromium left
 * the transcript, a container inside the chat's, on a stale container-query result).
 */
describe('the size marks on the chat surface', () => {
  function measuredAt(size: { readonly width: number; readonly height: number }) {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        readonly callback: () => void
        constructor(callback: () => void) {
          this.callback = callback
        }
        observe(target: Element) {
          if (target.hasAttribute('data-chat-panel-main')) surfaceObservers.push(this.callback)
        }
        disconnect() {}
      },
    )
    document.documentElement.style.fontSize = '16px'
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(size.width)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(size.height)
    const { container, queryClient } = renderSurface()
    act(() => {
      for (const callback of surfaceObservers) callback()
    })
    const surface = container.querySelector<HTMLElement>('[data-chat-panel-main]')
    queryClient.clear()
    return surface
  }

  it('marks a phone-sized chat narrow', () => {
    const surface = measuredAt(PHONE)
    expect(surface?.getAttribute('data-chat-narrow')).toBe('true')
    expect(surface?.hasAttribute('data-chat-short')).toBe(false)
  })

  it('marks a landscape phone chat short', () => {
    const surface = measuredAt(LANDSCAPE_PHONE)
    expect(surface?.hasAttribute('data-chat-narrow')).toBe(false)
    expect(surface?.getAttribute('data-chat-short')).toBe('true')
  })

  it('leaves the main window chat unmarked', () => {
    const surface = measuredAt(ROOMY)
    expect(surface?.hasAttribute('data-chat-narrow')).toBe(false)
    expect(surface?.hasAttribute('data-chat-short')).toBe(false)
  })

  // The stylesheet takes its shares of the chat height from it (a choice list's 40%, a short chat
  // composer's sixth), so the chat need not be a size container.
  it('writes the measured chat height for the stylesheet, at each size', () => {
    expect(measuredAt(PHONE)?.style.getPropertyValue('--chat-block-size')).toBe('568px')
    expect(measuredAt(LANDSCAPE_PHONE)?.style.getPropertyValue('--chat-block-size')).toBe('320px')
  })

  // Past 40rem every share is at its cap: a resize there writes nothing, as each write restyles the
  // whole chat. A resize back under it writes the new height.
  it('writes no more than 40rem, and nothing again while a resize keeps that', () => {
    const surface = measuredAt(ROOMY)
    expect(surface?.style.getPropertyValue('--chat-block-size')).toBe('640px')
    const writes = vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty')
    const resizedTo = (height: number) => {
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height)
      act(() => {
        for (const callback of surfaceObservers) callback()
      })
    }

    resizedTo(ROOMY.height + 100)
    expect(writes).not.toHaveBeenCalledWith('--chat-block-size', expect.anything())

    resizedTo(SHRUNK_HEIGHT)
    expect(surface?.style.getPropertyValue('--chat-block-size')).toBe(`${String(SHRUNK_HEIGHT)}px`)
  })

  it('leaves the height unwritten while the chat is not laid out', () => {
    expect(measuredAt({ width: 0, height: 0 })?.style.getPropertyValue('--chat-block-size')).toBe(
      '',
    )
  })
})
