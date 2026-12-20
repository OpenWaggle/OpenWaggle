import type { WindowRole } from '@shared/window-role-argument'
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory, createRouter } from '@tanstack/react-router'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SIDEBAR_PAGE_IDS, SIDEBAR_PAGE_LABELS } from '@/shared/lib/sidebar-pages'
import { useUIStore } from '@/shell/ui-store'
import { routeTree } from '../../routeTree.gen'
import { SidebarPageRouteSurface } from '../-sidebar-page-route-surface'

/*
 * The Sidebar pages (ADR 0093) in the real route tree of the main window, and each page in its
 * frame. The pages' own bodies have their own tests; here a stand-in names the body that loaded.
 */
const mocks = vi.hoisted(() => ({
  getProviderModels: vi.fn(async () => []),
  getUpdateStatus: vi.fn(async () => ({ type: 'idle' as const })),
}))

vi.mock('@/shared/lib/window-role', () => {
  const role: WindowRole = { kind: 'main' }
  return { windowRole: () => role, popOutSessionId: () => null, isPopOutWindow: () => false }
})

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

function body(name: string) {
  return () => <section aria-label="Page body">{name}</section>
}

vi.mock('@/features/settings/components', () => ({
  AgentsSettingsSection: body('agents'),
  ArchivedSection: body('archived'),
  ExtensionsSection: body('extensions'),
  McpSection: body('mcp'),
  MemorySection: body('memory'),
  WaggleSection: body('waggle'),
}))
vi.mock('@/features/scheduled-tasks/components', () => ({ ScheduledTasksPage: body('scheduled') }))
vi.mock('@/features/skills/components', () => ({ SkillsPanel: body('skills') }))
vi.mock('@/features/usage-cost/components', () => ({ UsageCostPageView: body('usage') }))

/** ADR 0093: eight Settings tabs and three old routes became Sidebar pages. */
const MOVED_TABS = [
  'waggle',
  'extensions',
  'skills',
  'agents',
  'memory',
  'scheduled',
  'mcp',
  'archived',
]
const OLD_LINKS: readonly (readonly [string, string])[] = [
  ...MOVED_TABS.map((tab) => [`/settings/${tab}`, `/pages/${tab}`] as const),
  ['/usage', '/pages/usage'],
  ['/skills', '/pages/skills'],
  ['/agents', '/pages/agents'],
]

const initialUI = useUIStore.getInitialState()
afterEach(() => useUIStore.setState(initialUI, true))

async function landing(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient: new QueryClient() },
  })
  await router.load()
  return router.state.location.pathname
}

describe('Sidebar pages', () => {
  it.each(SIDEBAR_PAGE_IDS)('opens the %s page in its frame', async (page) => {
    expect(await landing(`/pages/${page}`)).toBe(`/pages/${page}`)

    render(<SidebarPageRouteSurface page={page} />)

    expect(screen.getByRole('heading', { level: 1, name: SIDEBAR_PAGE_LABELS[page] })).toBeVisible()
    expect(await screen.findByRole('region', { name: 'Page body' })).toHaveTextContent(page)
    // The sidebar stays, so the frame offers no way back of its own.
    expect(screen.queryByRole('button', { name: /back to app/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /show sidebar/i })).not.toBeInTheDocument()
  })

  it('shows Show sidebar in the bar while the sidebar is hidden', async () => {
    useUIStore.setState({ sidebarOpen: false })
    render(<SidebarPageRouteSurface page="memory" />)
    await screen.findByRole('region', { name: 'Page body' })

    const bar = screen.getByRole('banner')
    fireEvent.click(within(bar).getByRole('button', { name: 'Show sidebar' }))

    expect(useUIStore.getState().sidebarOpen).toBe(true)
  })

  it('sends an id that is no page home', async () => {
    expect(await landing('/pages/not-a-page')).toBe('/')
  })

  it.each(OLD_LINKS)('lands an old link to %s on %s', async (from, to) => {
    expect(await landing(from)).toBe(to)
  })

  it.each(['/settings', '/settings/worktrees', '/settings/connections'])(
    'keeps %s in Settings',
    async (path) => {
      expect(await landing(path)).toBe(path)
    },
  )
})
