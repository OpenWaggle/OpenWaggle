import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarPageFrame } from '../SidebarPageFrame'
import { useUIStore } from '../ui-store'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getUpdateStatus: async () => ({ type: 'idle' }),
    onUpdateStatus: () => () => undefined,
  }),
}))

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const initialUi = useUIStore.getInitialState()

function renderFrame(userAgent: string, sidebarOpen: boolean) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  useUIStore.setState({ sidebarOpen })
  render(
    <SidebarPageFrame title="Memory">
      <p>Notes</p>
    </SidebarPageFrame>,
  )
  return screen.getByRole('banner')
}

describe('SidebarPageFrame', () => {
  beforeEach(() => useUIStore.setState(initialUi, true))
  afterEach(() => vi.restoreAllMocks())

  it('names the page and has no Show sidebar while the sidebar is open', () => {
    const bar = renderFrame(MAC, true)

    expect(screen.getByRole('heading', { name: 'Memory' })).toBeInTheDocument()
    expect(screen.getByText('Notes')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show sidebar' })).toBeNull()
    // The sidebar's own strip holds the window buttons, so the bar starts at its edge.
    expect(bar).not.toHaveClass('pl-20')
  })

  it('shows Show sidebar clear of the macOS window buttons while the sidebar is hidden', async () => {
    const bar = renderFrame(MAC, false)

    expect(await screen.findByRole('button', { name: 'Show sidebar' })).toBeInTheDocument()
    expect(bar).toHaveClass('pl-20')
  })

  it('keeps no room where the window draws its own title bar', async () => {
    const bar = renderFrame(WINDOWS, false)

    expect(await screen.findByRole('button', { name: 'Show sidebar' })).toBeInTheDocument()
    expect(bar).not.toHaveClass('pl-20')
  })

  it('shows Show sidebar on narrow viewports even when desktop sidebarOpen is true', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 767px'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    try {
      const bar = renderFrame(MAC, true)

      expect(await screen.findByRole('button', { name: 'Show sidebar' })).toBeInTheDocument()
      expect(bar).toHaveClass('pl-20')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
