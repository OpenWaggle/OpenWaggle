import { screen, within } from '@testing-library/react'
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

import { queen, summary } from './hive-panel.test-utils'

/** The Hive of a Chat, which has no project: its members share the Chat folder (ADR 0076). */
describe('HivePanel in a Chat', () => {
  beforeEach(() => {
    useHivePanelViewStore.setState({ view: 'by-next-actor', showArchived: false, collapsed: {} })
    listHiveTreeSessionCatalogPage.mockReset()
    registerSidebarSessionActions(null)
  })

  it("shows a Chat's Hive working in the Chat folder, not a project checkout (ADR 0076)", async () => {
    const chatFolder = '/home/.openwaggle/chats/2026-05-01-trip-to-lisbon-chat0001'
    const inChat = { projectPath: null, chatFolderPath: chatFolder }
    listHiveTreeSessionCatalogPage.mockResolvedValue({
      root: { ...queen, ...inChat },
      members: [summary('active', inChat)],
      needsYouCount: 0,
    })
    renderWithQueryClient(<HivePanel sessionId="active" sessionInHive onClose={vi.fn()} />)

    const worker = await screen.findByRole('button', { name: /Open Worker Session: active/ })
    expect(worker).toHaveAccessibleName(
      'Open Worker Session: active, spawned by queen, state Working, workspace Chat folder',
    )
    expect(within(worker).getByTitle(`Workspace: ${chatFolder}`)).toHaveTextContent('Chat folder')
    expect(screen.getByRole('button', { name: /Open Queen Session: queen/ })).toHaveTextContent(
      'Chat folder',
    )
    expect(screen.queryByText('Checkout')).toBeNull()
  })
})
