import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useSidebarState } from '../../hooks/useSidebarState'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { resetSearchStores } from './Sidebar.search.test-utils'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./Sidebar.search.test-utils')).searchHostApi(),
  ),
}))

beforeEach(() => {
  resetSearchStores()
})

describe('the sections are never narrowed (ADR 0093)', () => {
  it('lists every Session in the sections while a query is set', () => {
    useSidebarFilterStore.setState({ query: 'audit' })
    const { result } = renderHookWithQueryClient(() => useSidebarState())

    const projectRows = result.current.sessionGroups.projects.flatMap((group) =>
      group.sessions.map((entry) => String(entry.id)),
    )
    // Every Session but the Worker, which lives in the Hive panel (ADR 0051).
    expect(projectRows.sort()).toEqual(['contains', 'project-only', 'quiet', 'starts', 'word'])
    expect(result.current.search.active).toBe(true)
  })
})
