import type {
  MemoryFolderPurpose,
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryNotesPage,
  MemoryNoteView,
  MemoryProviderNotesCount,
} from '@shared/types/memory-notes-page'
import type { MemoryProviderChoice } from '@shared/types/memory'
import { DEFAULT_MEMORY_VAULT_SETTINGS } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const VAULT = '/Users/me/Notes'
const NOW = Date.now()

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

const USER_PAGE: MemoryNoteView = {
  id: 'p_travel',
  environmentId: '',
  text: 'Travel',
  details: 'Window seat, always.',
  load: 'always',
  createdAt: NOW,
  updatedAt: NOW,
  generatedBy: 'user',
  readOnly: true,
  tokens: 9,
  source: { kind: 'none' },
}
const AGENT_PAGE: MemoryNoteView = {
  id: 'n_spanish',
  environmentId: 'env-home',
  text: 'Answers in Spanish',
  load: 'on-demand',
  createdAt: NOW,
  updatedAt: NOW,
  generatedBy: 'agent',
  tokens: 9,
  source: { kind: 'none' },
}

function page(notes: { always: MemoryNoteView[]; onDemand: MemoryNoteView[] }) {
  const loaded: MemoryNotesPage = {
    kind: 'loaded',
    scope: { kind: 'personal' },
    folder: { path: '/data/memory/personal', chosen: false },
    alwaysLoaded: { notes: notes.always, tokens: 9, limitTokens: 800, overLimit: 0 },
    onDemand: notes.onDemand,
    expired: [],
  }
  return loaded
}

const REPORT: MemoryNotesCopyReport = {
  copied: 2,
  skipped: 1,
  failed: [{ noteId: 'n_bad', text: 'Booking QX7K2P', reason: 'The disk is full.' }],
  unpinned: [{ noteId: 'n_long', text: 'A long pinned note' }],
  unread: [],
}

function createApi() {
  return {
    listMemoryNotes: vi.fn<() => Promise<MemoryNotesPage>>(() =>
      Promise.resolve(page({ always: [], onDemand: [] })),
    ),
    manageMemoryNotes: vi.fn(() => Promise.resolve({ kind: 'done' } as const)),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    getMemoryProviderNotesCount: vi.fn<
      (choice: MemoryProviderChoice) => Promise<MemoryProviderNotesCount>
    >(() => Promise.resolve({ kind: 'counted', notes: 3 })),
    copyMemoryNotes: vi.fn<(request: MemoryNotesCopyRequest) => Promise<MemoryNotesCopyReport>>(
      () => Promise.resolve(REPORT),
    ),
    selectMemoryFolder: vi.fn<(purpose?: MemoryFolderPurpose) => Promise<string | null>>(() =>
      Promise.resolve(VAULT),
    ),
    updateSettings: vi.fn(() => Promise.resolve({ ok: true } as const)),
    openPath: vi.fn(() => Promise.resolve(undefined)),
    getHomeDirectory: vi.fn(() => '/Users/me'),
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
})

function useVault(folder: string | null, excludedFolders: string[] = []) {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      memoryProvider: 'vault',
      memoryVault: { ...DEFAULT_MEMORY_VAULT_SETTINGS, folder, excludedFolders },
    },
  })
}

function option(name: string) {
  const picker = screen.getByRole('radiogroup', { name: 'Where notes are kept' })
  return within(picker).getByRole('radio', { name: new RegExp(name) })
}

it('offers OpenWaggle and the Obsidian vault, and shows the vault setup without switching', async () => {
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })

  expect(option('OpenWaggle \\(built-in\\)')).toHaveAttribute('aria-checked', 'true')
  expect(option('OpenWaggle')).toHaveTextContent('In use')
  expect(screen.queryByRole('region', { name: 'Obsidian vault setup' })).toBeNull()

  fireEvent.click(option('Obsidian vault'))

  const setup = screen.getByRole('region', { name: 'Obsidian vault setup' })
  expect(within(setup).getByText('No vault chosen yet.')).toBeInTheDocument()
  expect(within(setup).getByRole('button', { name: 'Keep notes in this vault' })).toBeDisabled()
  expect(
    within(setup).getByText(/Private pages are searchable until you leave/),
  ).toBeInTheDocument()
  const leftOut = within(setup).getByRole('list', { name: 'Left-out folders' })
  expect(leftOut).toHaveTextContent('.obsidian/always left out')
  expect(leftOut).toHaveTextContent('.trash/always left out')
  expect(api.getMemoryProviderNotesCount).not.toHaveBeenCalled()

  fireEvent.click(within(setup).getByRole('button', { name: 'Choose vault…' }))
  expect(api.selectMemoryFolder).toHaveBeenCalledWith({ kind: 'vault' })
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenCalledWith({
      memoryVault: { ...DEFAULT_MEMORY_VAULT_SETTINGS, folder: VAULT },
    }),
  )
  expect(await within(setup).findByText('~/Notes')).toBeInTheDocument()
  expect(api.updateSettings).not.toHaveBeenCalledWith({ memoryProvider: 'vault' })
})

it('changes the agent folder, refusing one outside the vault, and adds and removes left-out folders', async () => {
  useVault(VAULT, ['Journal'])
  api.selectMemoryFolder.mockResolvedValueOnce('Health')
  renderWithQueryClient(<MemorySection />)
  const setup = await screen.findByRole('region', { name: 'Obsidian vault setup' })
  // In use already, so the setup offers no switch.
  expect(within(setup).queryByRole('button', { name: 'Keep notes in this vault' })).toBeNull()

  const agentFolder = within(setup).getByRole('textbox', { name: "The agent's folder" })
  expect(agentFolder).toHaveValue('OpenWaggle')
  fireEvent.change(agentFolder, { target: { value: '../Elsewhere' } })
  fireEvent.blur(agentFolder)
  expect(within(setup).getByRole('alert')).toHaveTextContent('Name a folder inside the vault')
  fireEvent.change(agentFolder, { target: { value: ' Agents/OpenWaggle/ ' } })
  fireEvent.keyDown(agentFolder, { key: 'Enter' })
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenLastCalledWith({
      memoryVault: expect.objectContaining({ agentFolder: 'Agents/OpenWaggle' }),
    }),
  )

  fireEvent.click(within(setup).getByRole('button', { name: 'Leave out a folder…' }))
  expect(api.selectMemoryFolder).toHaveBeenCalledWith({ kind: 'in-vault', vault: VAULT })
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenLastCalledWith({
      memoryVault: expect.objectContaining({ excludedFolders: ['Journal', 'Health'] }),
    }),
  )
  fireEvent.click(within(setup).getByRole('button', { name: 'Stop leaving out Journal' }))
  await waitFor(() =>
    expect(api.updateSettings).toHaveBeenLastCalledWith({
      memoryVault: expect.objectContaining({ excludedFolders: ['Health'] }),
    }),
  )
})

it('asks before switching, copies, reports what failed and what loads on demand, then switches', async () => {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      memoryVault: { ...DEFAULT_MEMORY_VAULT_SETTINGS, folder: VAULT },
    },
  })
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })
  fireEvent.click(option('Obsidian vault'))
  fireEvent.click(screen.getByRole('button', { name: 'Keep notes in this vault' }))

  const dialog = await screen.findByRole('dialog', {
    name: 'Copy your 3 notes into your Obsidian vault?',
  })
  expect(api.getMemoryProviderNotesCount).toHaveBeenCalledWith('comb')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy' }))

  const report = await screen.findByRole('dialog', {
    name: 'Notes copied into your Obsidian vault',
  })
  expect(api.copyMemoryNotes).toHaveBeenCalledWith({ from: 'comb', to: 'vault' })
  expect(within(report).getByRole('status')).toHaveTextContent(
    'Copied 2 notes, skipped 1 already there, 1 failed. Notes are now kept in your Obsidian vault.',
  )
  expect(within(report).getByText('A long pinned note')).toBeInTheDocument()
  expect(within(report).getByRole('alert')).toHaveTextContent('“Booking QX7K2P”: The disk is full.')
  expect(api.updateSettings).toHaveBeenCalledWith({ memoryProvider: 'vault' })

  fireEvent.click(within(report).getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(option('Obsidian vault')).toHaveTextContent('In use')
})

it('starts empty without copying, and Cancel keeps the provider in use', async () => {
  useVault(VAULT)
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })

  fireEvent.click(option('OpenWaggle'))
  const dialog = await screen.findByRole('dialog', { name: 'Copy your 3 notes into OpenWaggle?' })
  expect(api.getMemoryProviderNotesCount).toHaveBeenCalledWith('vault')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(option('Obsidian vault')).toHaveAttribute('aria-checked', 'true')
  expect(api.updateSettings).not.toHaveBeenCalled()

  fireEvent.click(option('OpenWaggle'))
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start empty' }),
  )
  await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ memoryProvider: 'comb' }))
  expect(api.copyMemoryNotes).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('switches at once when there is nothing to copy, and keeps the provider when nothing could be copied', async () => {
  useVault(VAULT)
  api.getMemoryProviderNotesCount.mockResolvedValueOnce({ kind: 'counted', notes: 0 })
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })

  fireEvent.click(option('OpenWaggle'))
  await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ memoryProvider: 'comb' }))
  expect(screen.queryByRole('dialog')).toBeNull()

  api.copyMemoryNotes.mockResolvedValueOnce({
    copied: 0,
    skipped: 0,
    failed: [],
    unpinned: [],
    unread: [{ scope: { kind: 'personal' }, reason: 'The drive is gone.' }],
  })
  fireEvent.click(option('Obsidian vault'))
  fireEvent.click(screen.getByRole('button', { name: 'Keep notes in this vault' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Copy' }))

  const report = await screen.findByRole('dialog', { name: 'Notes not copied' })
  expect(within(report).getByRole('alert')).toHaveTextContent('Personal notes: The drive is gone.')
  expect(within(report).getByRole('status')).toHaveTextContent('notes are still kept in OpenWaggle')
  expect(api.updateSettings).not.toHaveBeenCalledWith({ memoryProvider: 'vault' })
})

it("shows the user's vault pages read-only, with Pin and Unpin, and the agent's pages as notes", async () => {
  useVault(VAULT)
  api.listMemoryNotes.mockResolvedValue(page({ always: [USER_PAGE], onDemand: [AGENT_PAGE] }))
  renderWithQueryClient(<MemorySection />)

  const always = await screen.findByRole('region', { name: 'Always loaded' })
  expect(within(always).getByText('Read-only')).toBeInTheDocument()
  expect(within(always).getByText('Your page in the vault')).toBeInTheDocument()
  expect(within(always).queryByRole('button', { name: 'Edit' })).toBeNull()
  expect(within(always).queryByRole('button', { name: 'Delete' })).toBeNull()
  fireEvent.click(within(always).getByRole('button', { name: 'Unpin: load on demand' }))
  await waitFor(() =>
    expect(api.manageMemoryNotes).toHaveBeenCalledWith({
      operation: 'set-load',
      scope: { kind: 'personal' },
      noteId: 'p_travel',
      load: 'on-demand',
    }),
  )

  const onDemand = screen.getByRole('region', { name: 'On demand' })
  expect(within(onDemand).getByRole('button', { name: 'Edit' })).toBeInTheDocument()
  expect(within(onDemand).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  // The vault has its own setup, so Comb's folder card is not shown.
  expect(screen.queryByRole('region', { name: 'Notes folder' })).toBeNull()
})

it('shows the unavailable state when the vault cannot be read', async () => {
  useVault('/Volumes/Gone/Notes')
  api.listMemoryNotes.mockResolvedValue({
    kind: 'unavailable',
    scope: { kind: 'personal' },
    folder: null,
    reason: 'The vault /Volumes/Gone/Notes cannot be read.',
  })
  renderWithQueryClient(<MemorySection />)

  expect(await screen.findByText(/These notes cannot be read now/)).toHaveTextContent(
    'The vault /Volumes/Gone/Notes cannot be read.',
  )
})
