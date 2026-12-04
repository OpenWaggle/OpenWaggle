import { SessionId } from '@shared/types/brand'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { archivedPage, sessionItem } from './archived-section.test-utils'

const api = vi.hoisted(() => ({
  queryArchivedItems: vi.fn(),
  listArchivedItemRefs: vi.fn(),
  setArchivedItems: vi.fn(),
  deleteArchivedSessions: vi.fn(),
  getChatFolderContents: vi.fn(),
  showConfirm: vi.fn(),
  closeBrowserPreview: vi.fn(async () => undefined),
  unregisterBrowserPreviewOwner: vi.fn(async () => undefined),
}))

vi.mock('@/shared/lib/ipc', () => ({ api }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => vi.fn(async () => undefined),
}))
vi.mock('@/features/sessions/state', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSessionStore: (selector: (state: { loadSessions: () => Promise<void> }) => unknown) =>
    selector({ loadSessions: async () => undefined }),
}))

import { ArchivedSection } from '../sections/ArchivedSection'

/** An archived Chat: a Session with no project (ADR 0075). */
const chatItem = { ...sessionItem, projectPath: null }

/** Deleting an archived Chat from Settings > Archived items moves its folder to the Trash (ADR 0075). */
describe('ArchivedSection Chat folders', () => {
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockReset()
    api.queryArchivedItems.mockResolvedValue(archivedPage([sessionItem]))
    api.showConfirm.mockResolvedValue(true)
    api.getChatFolderContents.mockResolvedValue(null)
    api.deleteArchivedSessions.mockImplementation(async (sessionIds: string[]) => ({
      deleted: sessionIds,
      skipped: [],
      missing: [],
      failed: [],
      keptChatFolders: [],
    }))
  })

  it('says a Chat folder moves to the Trash, with its files, before deleting the Chat', async () => {
    api.queryArchivedItems.mockResolvedValue(archivedPage([chatItem]))
    api.getChatFolderContents.mockResolvedValue({
      path: '/home/.openwaggle/chats/settings-chat',
      fileCount: 2,
      fileCountCapped: false,
    })
    renderWithQueryClient(<ArchivedSection />)
    await screen.findByText('Migrate settings to Effect Schema')

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Migrate settings to Effect Schema permanently' }),
    )

    await waitFor(() =>
      expect(api.showConfirm).toHaveBeenCalledWith(
        'Delete permanently?',
        'This permanently deletes this chat and the archived Workers under it. Its folder, with 2 files, moves to the Trash.',
      ),
    )
    expect(api.getChatFolderContents).toHaveBeenCalledWith(SessionId('session-settings'))
  })

  it('names the Chat folder a Session moved to a project still owns, and calls it a session', async () => {
    api.getChatFolderContents.mockResolvedValue({
      path: '/home/.openwaggle/chats/settings-chat',
      fileCount: 2,
      fileCountCapped: false,
    })
    renderWithQueryClient(<ArchivedSection />)
    await screen.findByText('Migrate settings to Effect Schema')

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Migrate settings to Effect Schema permanently' }),
    )

    await waitFor(() =>
      expect(api.showConfirm).toHaveBeenCalledWith(
        'Delete permanently?',
        "This permanently deletes this session and the archived Workers under it. The chat folder it started in, \u201csettings-chat\u201d, with 2 files, moves to the Trash. The project's files stay.",
      ),
    )
  })

  it('says where a Chat folder stayed when the Trash refused it', async () => {
    api.deleteArchivedSessions.mockResolvedValue({
      deleted: [SessionId('session-settings')],
      skipped: [],
      missing: [],
      failed: [],
      keptChatFolders: [{ sessionId: SessionId('session-settings'), path: '/chats/settings' }],
    })
    renderWithQueryClient(<ArchivedSection />)
    await screen.findByText('Migrate settings to Effect Schema')

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Migrate settings to Effect Schema permanently' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The chat was deleted, but its folder could not be moved to the Trash. It is still at /chats/settings.',
    )
  })
})
