import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginSessionRemoval, useSessionRemovalStore } from '@/features/sessions/state'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'

const api = vi.hoisted(() => ({
  listHiveTreeSessionCatalogPage: vi.fn(),
  getChatFolderContents: vi.fn(),
  listSessionSavedNotes: vi.fn(),
  showConfirm: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(async () => undefined),
}))

import { HivePanel } from '../HivePanel'

import { hivePage, sessionActionsStub, summary, workerLineage } from './hive-panel.test-utils'

const HIVE: readonly SessionSummary[] = ['first', 'second', 'third'].map((id, index) =>
  summary(id, { createdAt: index + 1, lineage: { ...workerLineage, delegationState: 'working' } }),
)

/** The Sidebar's archive and delete, which take the row away at the click. */
function registerRemovals() {
  const actions = sessionActionsStub()
  vi.mocked(actions.archive).mockImplementation((sessionId) => {
    beginSessionRemoval([SessionId(String(sessionId))], 'archive')
  })
  vi.mocked(actions.delete).mockImplementation((sessionId) => {
    beginSessionRemoval([SessionId(String(sessionId))], 'delete')
  })
  registerSidebarSessionActions(actions)
}

async function renderHive() {
  renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)
  await screen.findByRole('button', { name: 'Open session actions for third' })
}

/** Opens a row's ⋯ menu from the keyboard and picks an item, which takes focus in the menu. */
function pickFromMenu(title: string, item: string) {
  const actions = screen.getByRole('button', { name: `Open session actions for ${title}` })
  actions.focus()
  fireEvent.click(actions)
  const menuItem = screen.getByRole('button', { name: item })
  menuItem.focus()
  fireEvent.click(menuItem)
}

const treeItem = (title: string) =>
  screen.queryByRole('treeitem', { name: new RegExp(`Session: ${title}\\b`, 'u') })
const stateRow = (title: string) =>
  screen.queryByRole('button', { name: new RegExp(`Open Worker Session: ${title},`, 'u') })

beforeEach(() => {
  useSessionRemovalStore.setState({ removals: new Map(), archives: new Map(), restores: new Map() })
  for (const mock of Object.values(api)) mock.mockReset()
  api.listHiveTreeSessionCatalogPage.mockImplementation(async () => hivePage(HIVE))
  api.getChatFolderContents.mockResolvedValue(null)
  api.listSessionSavedNotes.mockResolvedValue([])
  api.showConfirm.mockResolvedValue(true)
  registerRemovals()
})

afterEach(() => {
  registerSidebarSessionActions(null)
})

describe('the Hive tree: focus when a row leaves at the click', () => {
  beforeEach(() => {
    useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
  })

  it('moves to the next row, which becomes the tree’s tab stop, when one is archived', async () => {
    await renderHive()

    pickFromMenu('second', 'Archive session')

    expect(treeItem('second')).toBeNull()
    const next = treeItem('third')
    expect(document.activeElement).toBe(next)
    expect(next).toHaveAttribute('tabindex', '0')
  })

  it('moves to the previous row when the last one is deleted, after its confirmation', async () => {
    await renderHive()

    pickFromMenu('third', 'Delete session')

    await waitFor(() => expect(treeItem('third')).toBeNull())
    expect(document.activeElement).toBe(treeItem('second'))
  })
})

describe('the By next actor view: focus when a row moves to the Archived group', () => {
  beforeEach(() => {
    useHivePanelViewStore.setState({ view: 'by-next-actor', showArchived: false, collapsed: {} })
  })

  it('moves to the next row of the group it left', async () => {
    await renderHive()

    pickFromMenu('first', 'Archive session')

    expect(await screen.findByRole('button', { name: 'Archived · 1' })).toBeInTheDocument()
    expect(document.activeElement).toBe(stateRow('second'))
  })
})
