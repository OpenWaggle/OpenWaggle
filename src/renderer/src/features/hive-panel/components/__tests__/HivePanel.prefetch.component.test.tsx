import { SessionId } from '@shared/types/brand'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'

const mockApi = vi.hoisted(() => ({
  listHiveTreeSessionCatalogPage: vi.fn(),
  getSessionDetail: vi.fn(async () => null),
  getSessionWorkspace: vi.fn(async () => null),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mockApi),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(async () => undefined),
}))

import { HivePanel } from '../HivePanel'

import { hivePage, summary } from './hive-panel.test-utils'

/*
 * Opening a Hive member flashed the chat's loading placeholders on its first open; its rows read
 * the member ahead, like the sidebar's.
 */

async function renderHive() {
  mockApi.listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage([summary('worker-a')]))
  renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)
  await screen.findAllByRole(
    useHivePanelViewStore.getState().view === 'tree' ? 'treeitem' : 'button',
    {
      name: /Session: worker-a\b/u,
    },
  )
}

describe('HivePanel prefetch', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerSidebarSessionActions(null)
    useChatStore.setState({
      sessionById: new Map(),
      missingSessionIds: new Set(),
      activeSessionId: SessionId('queen'),
      activeSession: null,
    })
  })

  it('reads a tree row ahead once the pointer or keyboard focus rests on it', async () => {
    useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
    await renderHive()
    const row = screen.getByRole('treeitem', { name: /Session: worker-a\b/u })

    fireEvent.pointerEnter(row)
    await waitFor(() => expect(mockApi.getSessionDetail).toHaveBeenCalledWith('worker-a'))

    mockApi.getSessionDetail.mockClear()
    fireEvent.pointerLeave(row)
    act(() => row.focus())
    await waitFor(() => expect(mockApi.getSessionDetail).toHaveBeenCalledWith('worker-a'))
    expect(useChatStore.getState().activeSessionId).toBe('queen')
  })

  it('reads a By next actor row ahead once the pointer rests on it', async () => {
    useHivePanelViewStore.setState({ view: 'by-next-actor', showArchived: false, collapsed: {} })
    await renderHive()

    fireEvent.pointerEnter(screen.getByRole('button', { name: /Open Worker Session: worker-a,/u }))

    await waitFor(() => expect(mockApi.getSessionDetail).toHaveBeenCalledWith('worker-a'))
    expect(useChatStore.getState().activeSessionId).toBe('queen')
  })
})
