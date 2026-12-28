import {
  type ArchivedItem,
  type ArchivedItemRef,
  archivedItemKey,
} from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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

const SELECTION = { name: 'Selected archived items' } as const

/** What the Host holds archived: its reads list it, and its answers change it. */
const archive = new Map<string, ArchivedItem>()

/** Each restore or delete waits for the test to answer it. */
const answers: { readonly answer: (failed: readonly string[]) => void }[] = []

function failures(refs: readonly ArchivedItemRef[], failed: readonly string[]) {
  return refs
    .filter((ref) => failed.includes(String(ref.sessionId)))
    .map((ref) => ({ ref, message: 'Session is busy' }))
}

/** Answers the oldest change still out, refusing the sessions named in `failed`. */
async function answer(...failed: readonly string[]) {
  await waitFor(() => expect(answers.length).toBeGreaterThan(0))
  answers.shift()?.answer(failed)
}

function rowTitles() {
  return [...document.querySelectorAll('[data-qa="archived-item-row"]')].map(
    (row) => row.querySelector('span.truncate')?.textContent,
  )
}

async function renderPage() {
  const { client } = renderWithQueryClient(<ArchivedSection />)
  await screen.findByText('Migrate settings to Effect Schema')
  return client
}

function restoreRow(title: string) {
  fireEvent.click(screen.getByRole('button', { name: `Restore ${title}` }))
}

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
        answers.push({
          answer: (failed) => {
            const refused = failures(
              items.map((item) => item.ref),
              failed,
            )
            const changed = items.filter(
              (item) => !refused.some((failure) => failure.ref === item.ref),
            )
            for (const item of changed) archive.delete(archivedItemKey(item.ref))
            resolve({
              changed: changed.map((item) => ({ ref: item.ref, archivedAt: 1_000 })),
              skipped: [],
              failed: refused,
            })
          },
        })
      }),
  )
  api.deleteArchivedSessions.mockImplementation(
    (sessionIds: readonly SessionId[]) =>
      new Promise((resolve) => {
        answers.push({
          answer: (failed) => {
            const deleted = sessionIds.filter((id) => !failed.includes(String(id)))
            for (const id of deleted) archive.delete(`session:${String(id)}`)
            resolve({
              deleted,
              skipped: [],
              missing: [],
              failed: sessionIds
                .filter((id) => failed.includes(String(id)))
                .map((sessionId) => ({ sessionId, message: 'Session is busy' })),
              keptChatFolders: [],
            })
          },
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

describe('Archived items before the Host answers', () => {
  it('takes a restored row off the page and out of the counts at the click', async () => {
    const client = await renderPage()

    restoreRow('Migrate settings to Effect Schema')
    // A read before the Host answers still lists the item.
    await client.refetchQueries()

    expect(rowTitles()).toEqual(['Fix MCP OAuth refresh flake', 'Alternative approach'])
    expect(screen.getByText('2 results')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Sessions 1' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'openwaggle (1)' })).toBeInTheDocument()

    await answer()
    await waitFor(() =>
      expect(useUIStore.getState().toastData?.message).toBe(
        'Restored “Migrate settings to Effect Schema”',
      ),
    )
    await waitFor(() => expect(useArchivedItemsLeavingStore.getState().leaving.size).toBe(0))
    expect(rowTitles()).toEqual(['Fix MCP OAuth refresh flake', 'Alternative approach'])
  })

  it('brings back, selected, only the items the Host could not restore, and says why', async () => {
    await renderPage()
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Select Migrate settings to Effect Schema' }),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alternative approach' }), {
      shiftKey: true,
    })

    fireEvent.click(screen.getByRole('button', { name: /^Restore 3$/u }))

    expect(rowTitles()).toEqual([])
    expect(screen.queryByRole('group', SELECTION)).toBeNull()
    await answer(String(transcriptItem.ref.sessionId))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not restore 1 item: Session is busy',
    )
    await waitFor(() => expect(rowTitles()).toEqual(['Fix MCP OAuth refresh flake']))
    expect(screen.getByRole('group', SELECTION)).toHaveTextContent('1 selected')
    expect(useUIStore.getState().toastData).toMatchObject({
      message: 'Restored 2 items. Could not restore 1 item: Session is busy',
      variant: 'error',
      action: { label: 'Undo' },
    })
  })

  it('keeps each change off the page until its own answer, whichever answers first', async () => {
    await renderPage()

    restoreRow('Migrate settings to Effect Schema')
    restoreRow('Alternative approach')
    expect(rowTitles()).toEqual(['Fix MCP OAuth refresh flake'])

    // The first restore is refused while the second is still out.
    await answer(String(sessionItem.ref.sessionId))
    await waitFor(() =>
      expect(rowTitles()).toEqual([
        'Migrate settings to Effect Schema',
        'Fix MCP OAuth refresh flake',
      ]),
    )
    await answer()
    await waitFor(() => expect(useArchivedItemsLeavingStore.getState().leaving.size).toBe(0))
    expect(rowTitles()).toEqual([
      'Migrate settings to Effect Schema',
      'Fix MCP OAuth refresh flake',
    ])
  })

  it('takes a deleted session off the page once confirmed, and brings it back with the reason when refused', async () => {
    await renderPage()

    fireEvent.click(
      screen.getByRole('button', { name: 'Delete Fix MCP OAuth refresh flake permanently' }),
    )

    await waitFor(() =>
      expect(rowTitles()).toEqual(['Migrate settings to Effect Schema', 'Alternative approach']),
    )
    expect(screen.getByText('2 results')).toBeInTheDocument()
    await answer(String(transcriptItem.ref.sessionId))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete 1 session: Session is busy',
    )
    expect(useUIStore.getState().toastData?.message).toBe(
      'Could not delete 1 session: Session is busy',
    )
    await waitFor(() => expect(rowTitles()).toHaveLength(3))
  })

  it('shows the empty state at the click when the last items leave, and the refusal after', async () => {
    archive.delete(archivedItemKey(transcriptItem.ref))
    archive.delete(archivedItemKey(branchItem.ref))
    await renderPage()

    restoreRow('Migrate settings to Effect Schema')

    expect(screen.getByText('No archived sessions or branches')).toBeInTheDocument()
    await answer(String(sessionItem.ref.sessionId))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not restore 1 item: Session is busy',
    )
    expect(useUIStore.getState().toastData?.message).toBe(
      'Could not restore 1 item: Session is busy',
    )
    expect(await screen.findByText('Migrate settings to Effect Schema')).toBeInTheDocument()
  })

  it('leaves items still being restored out of a Select all', async () => {
    api.listArchivedItemRefs.mockResolvedValue({
      refs: [sessionItem.ref, transcriptItem.ref, branchItem.ref],
      total: 3,
    })
    await renderPage()
    restoreRow('Migrate settings to Effect Schema')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all 2' }))

    const selection = await screen.findByRole('group', SELECTION)
    expect(within(selection).getByText(/2 selected/u)).toBeInTheDocument()
  })
})
