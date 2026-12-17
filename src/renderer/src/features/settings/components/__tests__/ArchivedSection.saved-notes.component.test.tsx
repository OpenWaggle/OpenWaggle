import { SessionId } from '@shared/types/brand'
import type { SessionSavedNote } from '@shared/types/memory'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { archivedPage, sessionItem, transcriptItem } from './archived-section.test-utils'

const api = vi.hoisted(() => ({
  queryArchivedItems: vi.fn(),
  listArchivedItemRefs: vi.fn(),
  setArchivedItems: vi.fn(),
  deleteArchivedSessions: vi.fn(),
  getChatFolderContents: vi.fn(),
  countOwnedChatFolders: vi.fn(),
  listSessionSavedNotes: vi.fn(),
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

const SETTINGS = SessionId('session-settings')
const OAUTH = SessionId('session-oauth')

function saved(sessionId: string, noteId: string, text: string) {
  const note: SessionSavedNote = { sessionId, noteId, scope: 'personal', text }
  return note
}

async function deleteBothSessions() {
  renderWithQueryClient(<ArchivedSection />)
  await screen.findByText('Migrate settings to Effect Schema')
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Select Migrate settings to Effect Schema' }),
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select Fix MCP OAuth refresh flake' }))
  const selection = screen.getByRole('group', { name: 'Selected archived items' })
  fireEvent.click(within(selection).getByRole('button', { name: 'Delete' }))
  return screen.findByRole('dialog', { name: 'Delete 2 sessions permanently?' })
}

/** Deleting archived sessions that saved notes offers to delete their notes too (#622). */
describe('ArchivedSection saved notes', () => {
  beforeEach(() => {
    for (const mock of Object.values(api)) mock.mockReset()
    api.queryArchivedItems.mockResolvedValue(archivedPage([sessionItem, transcriptItem]))
    api.countOwnedChatFolders.mockResolvedValue(0)
    api.listSessionSavedNotes.mockResolvedValue([
      saved(SETTINGS, 'n_1', 'Answers in Spanish'),
      saved(OAUTH, 'n_2', 'Uses metric units'),
      saved(OAUTH, 'n_3', 'Prefers pnpm'),
    ])
    api.deleteArchivedSessions.mockImplementation(async (sessionIds: string[]) => ({
      deleted: sessionIds,
      skipped: [],
      missing: [],
      failed: [],
      keptChatFolders: [],
    }))
  })

  it('offers one choice for every note the sessions saved, off by default', async () => {
    const dialog = await deleteBothSessions()

    expect(api.listSessionSavedNotes).toHaveBeenCalledWith([SETTINGS, OAUTH])
    expect(api.showConfirm).not.toHaveBeenCalled()
    expect(
      within(dialog).getByText(
        "This permanently deletes these 2 sessions and the archived Workers under them. This cannot be undone. The agent won't find these sessions in searches anymore.",
      ),
    ).toBeVisible()
    const option = within(dialog).getByRole('checkbox', {
      name: 'Also delete the 3 notes these sessions saved',
    })
    expect(option).not.toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(api.deleteArchivedSessions).toHaveBeenCalledWith([SETTINGS, OAUTH]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('deletes the notes with the sessions when ticked, and says when some stayed', async () => {
    api.deleteArchivedSessions.mockResolvedValue({
      deleted: [SETTINGS, OAUTH],
      skipped: [],
      missing: [],
      failed: [],
      keptChatFolders: [],
      savedNotes: { deleted: 1, failure: 'The notes folder is locked.' },
    })
    const dialog = await deleteBothSessions()

    await userEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'Also delete the 3 notes these sessions saved',
      }),
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(api.deleteArchivedSessions).toHaveBeenCalledWith([SETTINGS, OAUTH], {
        deleteSavedNotes: true,
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Deleted, but kept some of their notes: The notes folder is locked.',
    )
  })

  it('deletes nothing when the person cancels', async () => {
    const dialog = await deleteBothSessions()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.deleteArchivedSessions).not.toHaveBeenCalled()
  })
})
