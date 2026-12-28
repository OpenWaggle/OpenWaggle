import {
  type ArchivedItem,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useArchivedItemsLeavingStore } from '../../state/archived-items-leaving-store'
import {
  archivedPage,
  branchItem,
  FIXTURE_NOW,
  sessionItem,
  transcriptItem,
} from './archived-section.test-utils'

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

/** What the Host holds archived; a restore or delete waits for the test to answer it. */
const archive = new Map<string, ArchivedItem>()
const answers: ((refuse: boolean) => void)[] = []

async function answer(refuse: boolean) {
  await waitFor(() => expect(answers.length).toBeGreaterThan(0))
  answers.shift()?.(refuse)
}

async function renderPage() {
  renderWithQueryClient(<ArchivedSection />)
  await screen.findByText('Migrate settings to Effect Schema')
}

/** Presses a row's control from the keyboard: focused first, as Tab leaves it. */
function press(name: string) {
  const button = screen.getByRole('button', { name })
  button.focus()
  fireEvent.click(button)
}

const heading = () => screen.getByRole('heading', { name: 'Archived sessions and branches' })

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXTURE_NOW)
  archive.clear()
  for (const item of [sessionItem, transcriptItem, branchItem]) {
    archive.set(archivedItemKey(item.ref), item)
  }
  answers.length = 0
  useArchivedItemsLeavingStore.setState({ leaving: new Map() })
  useUIStore.getState().clearToast()
  api.queryArchivedItems.mockImplementation(async () => archivedPage([...archive.values()]))
  api.setArchivedItems.mockImplementation(
    ({ items }: { items: readonly { ref: ArchivedItemRef }[] }) =>
      new Promise((resolve) => {
        answers.push((refuse) => {
          if (!refuse) for (const item of items) archive.delete(archivedItemKey(item.ref))
          resolve({
            changed: refuse ? [] : items.map((item) => ({ ref: item.ref, archivedAt: 1_000 })),
            skipped: [],
            failed: refuse
              ? items.map((item) => ({ ref: item.ref, message: 'Session is busy' }))
              : [],
          })
        })
      }),
  )
  api.deleteArchivedSessions.mockImplementation(
    (sessionIds: readonly SessionId[]) =>
      new Promise((resolve) => {
        answers.push(() => {
          for (const id of sessionIds) archive.delete(`session:${String(id)}`)
          resolve({
            deleted: sessionIds,
            skipped: [],
            missing: [],
            failed: [],
            keptChatFolders: [],
          })
        })
      }),
  )
  api.showConfirm.mockResolvedValue(true)
  api.getChatFolderContents.mockResolvedValue(null)
  api.countOwnedChatFolders.mockResolvedValue(0)
  api.listSessionSavedNotes.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('focus when an archived row leaves at the click', () => {
  it('moves from a restored row to the next row’s Restore, and stays there when the Host refuses', async () => {
    await renderPage()

    press('Restore Migrate settings to Effect Schema')

    const next = screen.getByRole('button', { name: 'Restore Fix MCP OAuth refresh flake' })
    expect(document.activeElement).toBe(next)
    await answer(true)
    expect(await screen.findByText('Migrate settings to Effect Schema')).toBeInTheDocument()
    expect(document.activeElement).toBe(next)
  })

  it('moves from the last row to the previous row’s Restore', async () => {
    await renderPage()

    press('Restore Alternative approach')

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Restore Fix MCP OAuth refresh flake' }),
    )
  })

  it('moves from a deleted row to the next row’s Delete once the delete is confirmed', async () => {
    await renderPage()

    press('Delete Migrate settings to Effect Schema permanently')

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Delete Fix MCP OAuth refresh flake permanently' }),
      ),
    )
  })

  it('goes to the page’s heading when the last row leaves', async () => {
    archive.delete(archivedItemKey(transcriptItem.ref))
    archive.delete(archivedItemKey(branchItem.ref))
    await renderPage()

    press('Restore Migrate settings to Effect Schema')

    expect(screen.getByText('No archived sessions or branches')).toBeInTheDocument()
    expect(document.activeElement).toBe(heading())
  })

  it('goes to the page’s heading when a bulk restore empties the selection bar', async () => {
    await renderPage()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alternative approach' }))

    press('Restore 1')

    expect(screen.queryByRole('group', { name: 'Selected archived items' })).toBeNull()
    expect(document.activeElement).toBe(heading())
  })

  it('leaves focus that was elsewhere where it is', async () => {
    await renderPage()
    const search = screen.getByRole('searchbox', { name: 'Search archived items' })
    search.focus()

    fireEvent.click(
      screen.getByRole('button', { name: 'Restore Migrate settings to Effect Schema' }),
    )

    expect(screen.queryByText('Migrate settings to Effect Schema')).toBeNull()
    expect(document.activeElement).toBe(search)
  })
})
