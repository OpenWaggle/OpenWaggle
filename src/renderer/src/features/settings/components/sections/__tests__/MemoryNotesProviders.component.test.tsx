import type {
  MemoryNotesCommand,
  MemoryNotesCommandResult,
  MemoryNotesPage,
  MemoryNoteView,
  MemorySkippedProvider,
} from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  COMB_ONLY,
  combProvider,
  extensionProvider,
  providersPage,
} from './memory-providers.test-support'

const NOW = Date.now()
const VAULT_KEY = 'ext:acme.vault/vault'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

function note(overrides: Partial<MemoryNoteView> & Pick<MemoryNoteView, 'id' | 'text'>) {
  const view: MemoryNoteView = {
    environmentId: 'env-home',
    load: 'on-demand',
    createdAt: NOW,
    updatedAt: NOW,
    generatedBy: 'agent',
    tokens: 12,
    source: { kind: 'none' },
    providerKey: 'comb',
    ...overrides,
  }
  return view
}

const BUN = note({ id: 'n_bun', text: 'Prefers bun over npm in every project' })
const ROADMAP = note({
  id: `${VAULT_KEY}:Projects/roadmap.md`,
  text: 'OpenWaggle roadmap',
  providerKey: VAULT_KEY,
  readOnly: true,
  generatedBy: 'user',
  folder: 'Projects',
  openUrl: 'https://vault.example/Projects/roadmap',
})

function page(
  onDemand: readonly MemoryNoteView[],
  skippedProviders: readonly MemorySkippedProvider[] = [],
) {
  const loaded: MemoryNotesPage = {
    kind: 'loaded',
    scope: { kind: 'personal' },
    folder: { path: '/Users/me/memory/personal', chosen: false },
    alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
    onDemand,
    expired: [],
    skippedProviders,
  }
  return loaded
}

const COMB_AND_VAULT = providersPage([
  combProvider(),
  extensionProvider({
    key: VAULT_KEY,
    name: 'Obsidian vault',
    extensionId: 'acme.vault',
    readOnly: true,
    enabled: true,
  }),
])

function createApi() {
  return {
    listMemoryNotes: vi.fn(() =>
      Promise.resolve(
        page(
          [BUN, ROADMAP],
          [{ providerKey: 'ext:acme.slow/notes', name: 'Slow notes', reason: 'It took too long.' }],
        ),
      ),
    ),
    listMemoryProviders: vi.fn(() => Promise.resolve(COMB_AND_VAULT)),
    manageMemoryNotes: vi.fn<(command: MemoryNotesCommand) => Promise<MemoryNotesCommandResult>>(
      () => Promise.resolve({ kind: 'done' }),
    ),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    openMemoryNoteLink: vi.fn(() => Promise.resolve({ kind: 'opened' })),
    listExtensionContributions: vi.fn(() => Promise.resolve({ projectPaths: [], entries: [] })),
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
})

function noteRow(region: HTMLElement, text: string) {
  const item = within(region).getByText(text).closest('li')
  if (item === null) throw new Error(`no row for ${text}`)
  return item
}

it('names each note’s provider while several are on, and lets a read-only note only be pinned and opened', async () => {
  const user = userEvent.setup()
  renderWithQueryClient(<MemorySection />)
  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  await waitFor(() => expect(noteRow(onDemand, BUN.text)).toHaveTextContent('In Comb'))

  expect(screen.getByText(/^From every provider that is on\./)).toBeInTheDocument()
  const roadmap = noteRow(onDemand, ROADMAP.text)
  expect(roadmap).toHaveTextContent('In Obsidian vault')
  expect(within(roadmap).getByText('Read-only')).toBeInTheDocument()
  expect(within(roadmap).getByText('Projects/')).toBeInTheDocument()
  expect(within(roadmap).queryByRole('button', { name: 'Edit' })).toBeNull()
  expect(within(roadmap).queryByRole('button', { name: 'Delete' })).toBeNull()
  expect(within(noteRow(onDemand, BUN.text)).getByRole('button', { name: 'Edit' })).toBeVisible()

  await user.click(within(roadmap).getByRole('button', { name: 'Pin: always load' }))
  expect(api.manageMemoryNotes).toHaveBeenCalledWith({
    operation: 'set-load',
    scope: { kind: 'personal' },
    noteId: ROADMAP.id,
    load: 'always',
  })
  await user.click(within(roadmap).getByRole('button', { name: 'Open where it is kept' }))
  expect(api.openMemoryNoteLink).toHaveBeenCalledWith({
    scope: { kind: 'personal' },
    noteId: ROADMAP.id,
  })

  expect(screen.getByText('Notes from Slow notes are missing: It took too long.')).toBeVisible()
})

it('with one provider on, leaves the rows without a provider name', async () => {
  api.listMemoryProviders.mockResolvedValue(COMB_ONLY)
  api.listMemoryNotes.mockResolvedValue(page([BUN]))
  renderWithQueryClient(<MemorySection />)
  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  await screen.findByText('Built in')

  expect(noteRow(onDemand, BUN.text)).not.toHaveTextContent('In Comb')
  expect(screen.queryByText(/^From every provider that is on\./)).toBeNull()
})

// PR #650 review: a provider of thousands of notes rendered every row at once.
it('shows the first 200 notes of a group, and 200 more at each Show more', async () => {
  const user = userEvent.setup()
  const many = Array.from({ length: 450 }, (_, index) =>
    note({ id: `n_${String(index)}`, text: `Note ${String(index)}` }),
  )
  api.listMemoryNotes.mockResolvedValue(page(many))
  renderWithQueryClient(<MemorySection />)

  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  const rows = () => within(onDemand).getAllByRole('listitem')
  expect(rows()).toHaveLength(200)
  expect(within(onDemand).getByText('450 notes · the agent finds them by searching')).toBeVisible()

  await user.click(within(onDemand).getByRole('button', { name: 'Show 200 more' }))
  expect(rows()).toHaveLength(400)

  await user.click(within(onDemand).getByRole('button', { name: 'Show 50 more' }))
  expect(rows()).toHaveLength(450)
  expect(within(onDemand).queryByRole('button', { name: /^Show \d+ more$/ })).toBeNull()
})

// Round-2 review P2 & P3: shortened extension notes disable Edit with aria-describedby naming the
// provider, and "Confirmed by you" is shown only for Comb notes.
it('disables Edit on a shortened note with an accessible reason, and hides Confirmed by you on extension notes', async () => {
  const NOTION_KEY = 'ext:acme.notion/notes'
  const combConfirmed = note({
    id: 'n_comb_confirmed',
    text: 'Comb confirmed note',
    providerKey: 'comb',
    confirmedByUserAt: NOW,
  })
  const shortenedExtension = note({
    id: `${NOTION_KEY}:long-1`,
    text: `${'x'.repeat(299)}…`,
    providerKey: NOTION_KEY,
    shortened: true,
    confirmedByUserAt: NOW,
  })
  api.listMemoryProviders.mockResolvedValue(
    providersPage([
      combProvider(),
      extensionProvider({
        key: NOTION_KEY,
        name: 'Notion',
        extensionId: 'acme.notion',
        enabled: true,
      }),
    ]),
  )
  api.listMemoryNotes.mockResolvedValue(page([combConfirmed, shortenedExtension]))
  renderWithQueryClient(<MemorySection />)
  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  await waitFor(() => expect(noteRow(onDemand, combConfirmed.text)).toHaveTextContent('In Comb'))

  const combRow = noteRow(onDemand, combConfirmed.text)
  expect(within(combRow).getByText('Confirmed by you')).toBeInTheDocument()

  const extRow = noteRow(onDemand, shortenedExtension.text)
  expect(within(extRow).queryByText('Confirmed by you')).toBeNull()
  const editButton = within(extRow).getByRole('button', { name: 'Edit' })
  expect(editButton).toBeDisabled()
  expect(editButton).toHaveAccessibleDescription(
    'This note is longer than Memory shows. Edit it where it is kept, in Notion.',
  )

  // Deleting a shortened note shows a status line with no dead Undo button.
  const user = userEvent.setup()
  api.manageMemoryNotes.mockResolvedValueOnce({ kind: 'deleted', notes: [shortenedExtension] })
  await user.click(within(extRow).getByRole('button', { name: 'Delete' }))
  const status = await screen.findByRole('status')
  expect(status).toHaveTextContent(/shortened notes cannot be undone here/u)
  expect(within(status).queryByRole('button', { name: 'Undo' })).toBeNull()
})
