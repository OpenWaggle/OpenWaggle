import type { SessionSummary } from '@shared/types/session'
import { screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useSessionPopOutStore } from '@/features/session-pop-out/state'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'
import { HivePanel } from '../HivePanel'
import { hivePage, summary, workerLineage } from './hive-panel.test-utils'

const listHiveTreeSessionCatalogPage = vi.hoisted(() => vi.fn())

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({ listHiveTreeSessionCatalogPage }),
}))

function worker(id: string) {
  const session: SessionSummary = summary(id, {
    lineage: { ...workerLineage, delegationState: 'working' },
  })
  return session
}

function treeItem(name: string) {
  return screen.getByRole('treeitem', { name: new RegExp(`Session: ${name}\\b`, 'u') })
}

beforeEach(() => {
  listHiveTreeSessionCatalogPage.mockReset()
  registerSidebarSessionActions(null)
  useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
})

// A Worker has no sidebar row, so its Hive row says it is popped out.
it('reads "Popped out" on the row of the popped-out Worker only', async () => {
  useSessionPopOutStore.setState({ poppedOutSessionId: worker('worker-1').id, known: true })
  listHiveTreeSessionCatalogPage.mockResolvedValue(
    hivePage([worker('worker-1'), worker('worker-2')]),
  )

  renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)
  await screen.findByRole('treeitem', { name: /Session: worker-1\b/u })

  const popped = treeItem('worker-1').querySelector('[data-qa="hive-row-popped-out"]')
  expect(popped).toHaveTextContent('Popped out')
  expect(popped?.parentElement?.textContent).toMatch(/^Popped out · ./u)
  expect(treeItem('worker-2').querySelector('[data-qa="hive-row-popped-out"]')).toBeNull()
  expect(treeItem('queen').querySelector('[data-qa="hive-row-popped-out"]')).toBeNull()
})
