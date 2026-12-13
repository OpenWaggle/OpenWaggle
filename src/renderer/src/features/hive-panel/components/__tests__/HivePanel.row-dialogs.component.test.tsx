import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerSidebarSessionActions } from '@/features/sidebar/lib'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useHivePanelViewStore } from '../../state/hive-panel-view-store'

const ipc = vi.hoisted(() => ({
  listHiveTreeSessionCatalogPage: vi.fn(),
  getChatFolderContents: vi.fn(async () => null),
}))
const navigate = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}))

import { HivePanel } from '../HivePanel'

import { queen, sessionActionsStub, summary } from './hive-panel.test-utils'

/** A Chat's Hive: deleting a member asks in the Chat delete dialog (ADR 0076). */
const IN_CHAT = {
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-04-lisbon-weekend-chat0001',
}

describe("The Hive tree row menu's Chat delete dialog", () => {
  beforeEach(() => {
    useHivePanelViewStore.setState({ view: 'tree', showArchived: false, collapsed: {} })
    ipc.listHiveTreeSessionCatalogPage.mockResolvedValue({
      root: { ...queen, ...IN_CHAT },
      members: [summary('flights', IN_CHAT)],
      needsYouCount: 0,
    })
    navigate.mockClear()
    registerSidebarSessionActions(sessionActionsStub())
  })

  afterEach(() => {
    registerSidebarSessionActions(null)
  })

  it('keeps a right-click and a click inside the dialog to the dialog, not the row', async () => {
    renderWithQueryClient(<HivePanel sessionId="queen" sessionInHive onClose={vi.fn()} />)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open session actions for flights' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Delete session' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete \u201cflights\u201d?' })

    fireEvent.contextMenu(dialog.querySelector('h2') ?? dialog)
    expect(screen.queryByRole('button', { name: 'Rename session' })).toBeNull()
    expect(dialog.closest('[role="treeitem"]')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
  })
})
