import type {
  MemoryNotesCopyReport,
  MemoryNotesCopyRequest,
  MemoryProviderNotesCount,
} from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { combProvider, extensionProvider, providersPage } from './memory-providers.test-support'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemoryProvidersCard } from '../memory/MemoryProvidersCard'

const SQLITE_KEY = 'ext:mbrandt.sqlite/notes'
const PROVIDERS = providersPage([
  combProvider(),
  extensionProvider({ key: SQLITE_KEY, name: 'SQLite Memory', enabled: true }),
  // Read-only: never a side of a copy.
  extensionProvider({
    key: 'ext:acme.vault/vault',
    name: 'Obsidian vault',
    readOnly: true,
    enabled: true,
  }),
])

const REPORT: MemoryNotesCopyReport = {
  copied: 21,
  skipped: 2,
  failed: [{ noteId: 'n_3', text: 'Deploys go through staging', reason: 'The disk is full.' }],
  unpinned: [{ noteId: 'n_4', text: 'Writes UI copy in short sentences' }],
  shortened: [],
  unread: [{ scope: { kind: 'personal' }, reason: 'The folder is missing.' }],
}

function createApi() {
  return {
    listMemoryProviders: vi.fn(() => Promise.resolve(PROVIDERS)),
    countMemoryProviderNotes: vi.fn<(providerKey: string) => Promise<MemoryProviderNotesCount>>(
      () => Promise.resolve({ kind: 'counted', notes: 24 }),
    ),
    copyMemoryNotes: vi.fn<(request: MemoryNotesCopyRequest) => Promise<MemoryNotesCopyReport>>(
      () => Promise.resolve(REPORT),
    ),
  }
}

// The dialog loads on demand; loading its module first keeps a slow first transform from timing
// out the test's wait for it.
beforeAll(async () => {
  await import('../memory/CopyNotesDialog')
}, COLD_IMPORT_TIMEOUT_MS)

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS } })
})

async function openCopy() {
  const user = userEvent.setup()
  renderWithQueryClient(<MemoryProvidersCard combSetup={null} />)
  await user.click(await screen.findByRole('button', { name: 'Copy notes…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Copy notes' })
  return { user, dialog }
}

it('counts the notes first, then copies them into where new notes go and reports what it did', async () => {
  const { user, dialog } = await openCopy()

  expect(
    await within(dialog).findByText('Copy your 24 notes from SQLite Memory into Comb?'),
  ).toBeInTheDocument()
  expect(api.countMemoryProviderNotes).toHaveBeenCalledWith(SQLITE_KEY)
  const from = within(dialog).getByRole('combobox', { name: 'From' })
  expect(
    within(from)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Comb', 'SQLite Memory'])
  expect(api.copyMemoryNotes).not.toHaveBeenCalled()

  await user.click(within(dialog).getByRole('button', { name: 'Copy' }))

  expect(api.copyMemoryNotes).toHaveBeenCalledWith({ from: SQLITE_KEY, to: 'comb' })
  const report = await screen.findByRole('dialog', { name: 'Notes copied into Comb' })
  expect(within(report).getByRole('status')).toHaveTextContent(
    'Copied 21 notes, skipped 2 already there, 1 failed. The originals are left as they were.',
  )
  expect(within(report).getByText('Writes UI copy in short sentences')).toBeInTheDocument()
  const notCopied = within(report).getByRole('alert')
  expect(notCopied).toHaveTextContent('Personal notes: The folder is missing.')
  expect(notCopied).toHaveTextContent('“Deploys go through staging”: The disk is full.')

  await user.click(within(report).getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('swaps the sides when Into is set to From, and copies nothing from a provider with no notes', async () => {
  api.countMemoryProviderNotes.mockImplementation((providerKey) =>
    Promise.resolve(
      providerKey === 'comb'
        ? { kind: 'counted', notes: 0 }
        : { kind: 'unavailable', reason: 'The database file is locked.' },
    ),
  )
  const { user, dialog } = await openCopy()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Your notes in SQLite Memory cannot be read now: The database file is locked.',
  )
  expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeDisabled()

  await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Into' }), SQLITE_KEY)

  expect(within(dialog).getByRole('combobox', { name: 'From' })).toHaveValue('comb')
  expect(await within(dialog).findByText('Comb has no notes to copy.')).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: 'Copy' })).toBeDisabled()
})
