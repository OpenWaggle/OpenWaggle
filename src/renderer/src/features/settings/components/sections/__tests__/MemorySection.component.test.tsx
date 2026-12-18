import type { NoteRecord } from '@shared/types/memory'
import type {
  MemoryActivityCounts,
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNotesPage,
  MemoryNotesScope,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const PROJECT = '/work/openwaggle'
const PERSONAL_FOLDER = '/Users/me/Library/Application Support/openwaggle/memory/personal'
const NOW = Date.now()
const DAY = 86_400_000

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))
const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigate,
}))

import { MemorySection } from '../MemorySection'

function note(overrides: Partial<MemoryNoteView> & Pick<MemoryNoteView, 'id' | 'text'>) {
  const view: MemoryNoteView = {
    environmentId: 'env-home',
    load: 'always',
    createdAt: NOW - 2 * DAY,
    updatedAt: NOW - 2 * DAY,
    generatedBy: 'agent',
    tokens: 12,
    source: { kind: 'session', sessionId: 'chat-1', title: 'Plan the Lisbon trip', chat: true },
    ...overrides,
  }
  return view
}

const SPANISH = note({ id: 'n_spanish', text: 'Answers in Spanish', confirmedByUserAt: NOW - DAY })
const LAURA = note({
  id: 'n_laura',
  text: 'Partner is called Laura',
  overLimit: true,
  source: { kind: 'deleted-session', sessionId: 'chat-gone' },
})
const BOOKING = note({
  id: 'n_booking',
  text: 'Booking reference QX7K2P',
  load: 'on-demand',
  expiresAt: new Date(2027, 0, 11).getTime(),
})

function personalPage() {
  const page: MemoryNotesPage = {
    kind: 'loaded',
    scope: { kind: 'personal' },
    folder: { path: PERSONAL_FOLDER, chosen: false },
    alwaysLoaded: { notes: [SPANISH, LAURA], tokens: 900, limitTokens: 800, overLimit: 1 },
    onDemand: [BOOKING],
    expired: [],
  }
  return page
}

function projectPage(scope: MemoryNotesScope) {
  const page: MemoryNotesPage = {
    kind: 'loaded',
    scope,
    folder: { path: '/data/memory/projects/openwaggle', chosen: false },
    alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
    onDemand: [],
    expired: [],
  }
  return page
}

const COUNTS: MemoryActivityCounts = { days: 30, saved: 14, undone: 2, deleted: 1, edited: 3 }

function createApi() {
  return {
    listMemoryNotes: vi.fn((scope: MemoryNotesScope) =>
      Promise.resolve(scope.kind === 'personal' ? personalPage() : projectPage(scope)),
    ),
    manageMemoryNotes: vi.fn<(command: MemoryNotesCommand) => Promise<MemoryNotesCommandResult>>(
      () => Promise.resolve({ kind: 'done' }),
    ),
    getMemoryActivityCounts: vi.fn(() => Promise.resolve(COUNTS)),
    selectMemoryFolder: vi.fn(() => Promise.resolve<string | null>('/Users/me/Vault')),
    updateSettings: vi.fn(() => Promise.resolve({ ok: true } as const)),
    openPath: vi.fn(() => Promise.resolve(undefined)),
    getHomeDirectory: vi.fn(() => '/Users/me'),
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  navigate.mockReset()
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, memoryInChats: true, recentProjects: [PROJECT] },
  })
})

it('groups the notes as Sessions load them, with the meter, badges and sources', async () => {
  renderWithQueryClient(<MemorySection />)

  const always = await screen.findByRole('region', { name: 'Always loaded' })
  expect(within(always).getByText('900 / 800 tokens')).toHaveClass('text-error-text')
  expect(within(always).getByRole('status')).toHaveTextContent(
    'Over the limit: Sessions load the first 1 note and leave out 1.',
  )
  expect(within(always).getByText('Not loaded: over the limit')).toBeInTheDocument()
  expect(within(always).getByText('From a deleted Chat')).toBeInTheDocument()
  // Only the note the person approved is confirmed by them.
  expect(within(always).getAllByText('Confirmed by you')).toHaveLength(1)
  fireEvent.click(within(always).getByRole('button', { name: 'Plan the Lisbon trip' }))
  expect(navigate).toHaveBeenCalledWith({
    to: '/sessions/$sessionId',
    params: { sessionId: 'chat-1' },
  })

  const onDemand = screen.getByRole('region', { name: 'On demand' })
  expect(within(onDemand).getByText(/^Until /)).toHaveTextContent('2027')
  expect(screen.queryByRole('region', { name: 'Expired' })).toBeNull()
  expect(await screen.findByText('undone in the chat')).toBeInTheDocument()
  expect(screen.getByRole('switch', { name: 'Notes in Chats' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
})

it('shows why a pin was refused, and deletes with undo', async () => {
  renderWithQueryClient(<MemorySection />)
  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  api.manageMemoryNotes.mockResolvedValueOnce({
    kind: 'refused',
    message: 'Pinning this note would take always-loaded notes to about 950 tokens.',
  })

  fireEvent.click(within(onDemand).getByRole('button', { name: 'Pin: always load' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('about 950 tokens')
  expect(api.manageMemoryNotes).toHaveBeenCalledWith({
    operation: 'set-load',
    scope: { kind: 'personal' },
    noteId: 'n_booking',
    load: 'always',
  })

  const deleted: NoteRecord[] = [{ ...BOOKING }]
  api.manageMemoryNotes.mockResolvedValueOnce({ kind: 'deleted', notes: deleted })
  fireEvent.click(within(onDemand).getByRole('button', { name: 'Delete' }))
  const undoLine = await screen.findByText('Deleted “Booking reference QX7K2P”')
  fireEvent.click(
    within(undoLine.parentElement ?? document.body).getByRole('button', { name: 'Undo' }),
  )

  await waitFor(() =>
    expect(api.manageMemoryNotes).toHaveBeenLastCalledWith({
      operation: 'restore',
      scope: { kind: 'personal' },
      notes: deleted,
    }),
  )
})

it('edits a note in place and keeps its end date unless changed', async () => {
  renderWithQueryClient(<MemorySection />)
  const always = await screen.findByRole('region', { name: 'Always loaded' })
  fireEvent.click(within(always).getAllByRole('button', { name: 'Edit' })[0] ?? document.body)

  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Answers in Portuguese' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() =>
    expect(api.manageMemoryNotes).toHaveBeenCalledWith({
      operation: 'edit',
      scope: { kind: 'personal' },
      noteId: 'n_spanish',
      text: 'Answers in Portuguese',
      details: '',
      until: { kind: 'keep' },
    }),
  )
})

it('reads the notes again each time it opens, since chats change them meanwhile', async () => {
  const first = renderWithQueryClient(<MemorySection />)
  expect(await screen.findByText('Answers in Spanish')).toBeInTheDocument()
  first.unmount()
  // A Chat deleted with its notes took them away while the page was closed.
  api.listMemoryNotes.mockImplementation((scope: MemoryNotesScope) =>
    Promise.resolve({
      ...personalPage(),
      scope,
      alwaysLoaded: { ...personalPage().alwaysLoaded, notes: [] },
    }),
  )

  renderWithQueryClient(<MemorySection />, first.client)
  await waitFor(() => expect(screen.queryByText('Answers in Spanish')).toBeNull())
})

it('turns on Ask me before saving, the setting save approvals read', async () => {
  renderWithQueryClient(<MemorySection />)
  const ask = await screen.findByRole('switch', { name: 'Ask me before saving' })
  // Not only web pages: any outside content makes a save wait.
  expect(
    screen.getByText(
      'Every save waits for your OK. A save after the agent read outside content, such as a web page, always does.',
    ),
  ).toBeInTheDocument()
  expect(ask).toHaveAttribute('aria-checked', 'false')

  fireEvent.click(ask)
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({ memoryAskBeforeSaving: true }),
  )
  await waitFor(() => expect(ask).toHaveAttribute('aria-checked', 'true'))
})

it('changes the notes folder without moving notes, and shows a project with only its Personal notes switch', async () => {
  renderWithQueryClient(<MemorySection />)
  // The home directory reads as ~; the title and Open folder keep the full path.
  const folder = await screen.findByText('~/Library/Application Support/openwaggle/memory/personal')
  expect(folder).toHaveAttribute('title', PERSONAL_FOLDER)
  fireEvent.click(screen.getByRole('button', { name: 'Open folder' }))
  expect(api.openPath).toHaveBeenCalledWith(PERSONAL_FOLDER)
  expect(screen.getByText(/does not move your notes/)).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({
      memoryCombFolders: { personal: '/Users/me/Vault', projects: {} },
    }),
  )

  fireEvent.change(screen.getByRole('combobox', { name: 'Notes to show' }), {
    target: { value: `project:${PROJECT}` },
  })
  expect(await screen.findByText(/Notes about the project itself come/)).toBeInTheDocument()
  // Project notes ship in stage 7: until then the page has no control for them.
  expect(screen.queryByRole('switch', { name: 'Keep notes for this project' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Move to Personal notes' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Change folder…' })).toBeNull()
  expect(api.listMemoryNotes).not.toHaveBeenCalledWith({ kind: 'project', projectPath: PROJECT })
  fireEvent.click(screen.getByRole('switch', { name: 'Use my Personal notes here' }))
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenLastCalledWith({
      memoryByProject: { [PROJECT]: { usePersonalNotes: false, keepProjectNotes: false } },
    }),
  )
})

it('labels an imported note with the file it came from, and the edit the person made later', async () => {
  const user = note({
    id: 'n_user',
    text: 'Keeps receipts in Documents/Tax',
    load: 'on-demand',
    generatedBy: 'user',
    source: { kind: 'none' },
  })
  const imported = note({
    id: 'n_imported',
    text: 'Prefers answers in British English',
    load: 'on-demand',
    generatedBy: 'user',
    source: { kind: 'none' },
    importedFrom: 'Hermes USER.md',
  })
  const importedEdited = note({
    id: 'n_imported_edited',
    text: 'Uses pnpm in the jotter repo',
    load: 'on-demand',
    generatedBy: 'user',
    source: { kind: 'none' },
    importedFrom: 'OpenClaw MEMORY.md',
    updatedAt: NOW - DAY,
  })
  api.listMemoryNotes.mockResolvedValue({
    ...personalPage(),
    onDemand: [user, imported, importedEdited],
  })
  renderWithQueryClient(<MemorySection />)

  const rowOf = async (text: string) => {
    const row = (await screen.findByText(text)).closest('li')
    if (!row) throw new Error(`No row for ${text}`)
    return row
  }
  const userRow = await rowOf(user.text)
  expect(userRow).toHaveTextContent('Written by you')
  expect(userRow).toHaveTextContent('edited by you')
  const importedRow = await rowOf(imported.text)
  expect(importedRow).toHaveTextContent(/Imported from Hermes USER\.md\s*·\s*added by you/)
  expect(importedRow).not.toHaveTextContent('Written by you')
  expect(importedRow).not.toHaveTextContent('edited by you')
  const editedRow = await rowOf(importedEdited.text)
  expect(editedRow).toHaveTextContent(
    /Imported from OpenClaw MEMORY\.md\s*·\s*added by you .+\s*·\s*edited by you/,
  )
})
