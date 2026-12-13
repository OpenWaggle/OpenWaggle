import { QueryClientProvider } from '@tanstack/react-query'
import { act, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'

const listHiveTreeSessionCatalogPage = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', () => ({ api: { listHiveTreeSessionCatalogPage } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(),
}))

import { HivePanel } from '../HivePanel'

import { hivePage, summary } from './hive-panel.test-utils'

function openSession(view: ReturnType<typeof renderWithQueryClient>, sessionId: string) {
  view.rerender(
    <QueryClientProvider client={view.client}>
      <HivePanel sessionId={sessionId} sessionInHive onClose={vi.fn()} />
    </QueryClientProvider>,
  )
}

function rowCount() {
  return within(screen.getByRole('tree', { name: 'Hive' })).queryAllByRole('treeitem').length
}

/**
 * Opening a member from the Hive panel shows the same Hive. Keying its read by the open Session
 * gave every first visit an empty key, so the panel painted only its header until the Host
 * answered, once per Worker (the "flash until every Worker was clicked once").
 */
describe('HivePanel across Sessions of one Hive', () => {
  beforeEach(() => {
    listHiveTreeSessionCatalogPage.mockReset()
    registerSidebarSessionActions(null)
    useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
  })

  it('keeps the Hive on screen, with no new read, when a member opens', async () => {
    listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage([summary('a'), summary('b')]))
    const view = renderWithQueryClient(
      <HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />,
    )
    await screen.findByRole('treeitem', { name: /Session: b\b/u })
    expect(rowCount()).toBe(3)
    // A read for the member would never answer: the rows must come from the Hive already read.
    listHiveTreeSessionCatalogPage.mockReturnValue(new Promise(() => {}))

    for (const sessionId of ['a', 'queen', 'b']) {
      openSession(view, sessionId)
      expect(rowCount()).toBe(3)
    }
    await act(async () => {})

    expect(rowCount()).toBe(3)
    expect(screen.getByRole('treeitem', { name: /Session: b\b/u })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(listHiveTreeSessionCatalogPage).toHaveBeenCalledTimes(1)
  })

  it('reads a Session outside the Hive on screen afresh', async () => {
    listHiveTreeSessionCatalogPage.mockResolvedValue(hivePage([summary('a')]))
    const view = renderWithQueryClient(
      <HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />,
    )
    await screen.findByRole('treeitem', { name: /Session: a\b/u })

    openSession(view, 'elsewhere')
    await act(async () => {})

    expect(listHiveTreeSessionCatalogPage).toHaveBeenLastCalledWith('elsewhere', 50, undefined)
  })
})
