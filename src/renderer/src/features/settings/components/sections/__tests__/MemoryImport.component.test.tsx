import type {
  MemoryImportFile,
  MemoryImportPreview,
  MemoryImportPreviewRequest,
  MemoryImportSource,
  MemoryNotesImportReport,
  MemoryNotesImportRequest,
} from '@shared/types/memory-note-import'
import type { MemoryNotesPage } from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { COLD_IMPORT_TIMEOUT_MS } from '@/test-utils/cold-import'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { COMB_ONLY } from './memory-providers.test-support'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

const HERMES_USER: MemoryImportSource = {
  tool: 'hermes',
  file: 'USER.md',
  path: '/Users/me/.hermes/memories/USER.md',
  entries: 4,
}
const OPENCLAW_MEMORY: MemoryImportSource = {
  tool: 'openclaw',
  file: 'MEMORY.md',
  path: '/Users/me/.openclaw/workspace/MEMORY.md',
  entries: 3,
}
const PREVIEW: MemoryImportPreview = {
  kind: 'drafts',
  origin: 'Hermes USER.md',
  drafts: [
    { text: 'Name: Sam, a backend engineer in Lisbon' },
    { text: 'Prefers answers in British English', alreadyThere: true },
    {
      text: 'Staging deploy token is [REDACTED_GITHUB_TOKEN], rotated monthly',
      removedSecrets: ['github-token'],
    },
    {
      text: '[REDACTED_API_KEY]',
      removedSecrets: ['api-key'],
      refused: 'The note text was only an API key, and notes never keep secrets.',
    },
  ],
}

const EMPTY_PAGE: MemoryNotesPage = {
  kind: 'loaded',
  scope: { kind: 'personal' },
  folder: null,
  alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
  onDemand: [],
  expired: [],
}

function importApi() {
  return {
    listMemoryNotes: vi.fn(() => Promise.resolve(EMPTY_PAGE)),
    listMemoryProviders: vi.fn(() => Promise.resolve(COMB_ONLY)),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    listMemoryImportSources: vi.fn(() =>
      Promise.resolve({ sources: [HERMES_USER, OPENCLAW_MEMORY] }),
    ),
    previewMemoryImport: vi.fn<
      (request: MemoryImportPreviewRequest) => Promise<MemoryImportPreview>
    >(() => Promise.resolve(PREVIEW)),
    importMemoryNotes: vi.fn<
      (request: MemoryNotesImportRequest) => Promise<MemoryNotesImportReport>
    >(() => Promise.resolve({ imported: 2, skipped: [], failed: [] })),
    chooseMemoryImportFile: vi.fn<() => Promise<MemoryImportFile | null>>(() =>
      Promise.resolve(null),
    ),
  }
}

// The dialog loads on demand; loading its module first keeps a slow first transform from timing
// out the test's wait for it.
beforeAll(async () => {
  await import('../memory/MemoryImportDialog')
}, COLD_IMPORT_TIMEOUT_MS)

let api = importApi()

beforeEach(() => {
  api = importApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
})

async function openImport() {
  const user = userEvent.setup()
  renderWithQueryClient(<MemorySection />)
  await user.click(await screen.findByRole('button', { name: 'Import from other tools…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Import from other tools' })
  return { user, dialog }
}

function draft(dialog: HTMLElement, text: string) {
  return within(dialog).getByRole('checkbox', { name: text })
}

it('lists the memory files found with their entries, then reviews one: ticks, duplicates, secrets', async () => {
  const { user, dialog } = await openImport()

  const found = within(dialog).getByRole('list', { name: 'Memory files found' })
  expect(
    within(found)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual([
    `Hermes · USER.md${HERMES_USER.path}4 entries`,
    `OpenClaw · MEMORY.md${OPENCLAW_MEMORY.path}3 entries`,
  ])
  expect(within(dialog).getByRole('button', { name: 'Choose a file…' })).toBeInTheDocument()

  await user.click(within(found).getByRole('button', { name: /Hermes · USER\.md/ }))

  expect(api.previewMemoryImport).toHaveBeenCalledWith({ kind: 'found', path: HERMES_USER.path })
  const review = await screen.findByRole('dialog', { name: 'Review Hermes USER.md' })
  expect(draft(review, 'Name: Sam, a backend engineer in Lisbon')).toBeChecked()
  expect(draft(review, 'Prefers answers in British English')).not.toBeChecked()
  expect(within(review).getByText('Already in your notes')).toBeInTheDocument()
  expect(within(review).getAllByText('1 secret removed')).toHaveLength(2)
  expect(within(review).queryByText(/ghp_/)).toBeNull()
  expect(draft(review, '[REDACTED_API_KEY]')).toBeDisabled()
  expect(draft(review, '[REDACTED_API_KEY]')).not.toBeChecked()
  expect(within(review).getByRole('button', { name: 'Import 2 notes' })).toBeEnabled()
  // Imported notes go where new notes are saved.
  expect(within(review).getByText(/go to your Personal notes in Comb/)).toBeInTheDocument()
  expect(api.importMemoryNotes).not.toHaveBeenCalled()
})

it('imports only the ticked notes, as edited, then reports and reads the notes again', async () => {
  const { user } = await openImport()
  await user.click(await screen.findByRole('button', { name: /Hermes · USER\.md/ }))
  const review = await screen.findByRole('dialog', { name: 'Review Hermes USER.md' })

  await user.click(
    within(review).getByRole('button', { name: 'Edit “Name: Sam, a backend engineer in Lisbon”' }),
  )
  const text = within(review).getByRole('textbox', { name: 'Note' })
  await user.clear(text)
  await user.type(text, 'Name: Sam, backend engineer')
  await user.clear(within(review).getByRole('textbox', { name: /Details/ }))
  await user.click(within(review).getByRole('button', { name: 'Done' }))
  expect(
    within(review).getByRole('button', { name: 'Edit “Name: Sam, backend engineer”' }),
  ).toHaveFocus()
  await user.click(
    draft(review, 'Staging deploy token is [REDACTED_GITHUB_TOKEN], rotated monthly'),
  )
  const notesRead = api.listMemoryNotes.mock.calls.length

  await user.click(within(review).getByRole('button', { name: 'Import 1 note' }))

  expect(api.importMemoryNotes).toHaveBeenCalledWith({
    origin: 'Hermes USER.md',
    notes: [{ text: 'Name: Sam, backend engineer' }],
  })
  const done = await screen.findByRole('dialog', { name: 'Notes imported' })
  expect(within(done).getByRole('status')).toHaveTextContent('Imported 2 notes.')
  await waitFor(() => expect(api.listMemoryNotes.mock.calls.length).toBeGreaterThan(notesRead))
  await user.click(within(done).getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('returns focus to Edit when an editor is cancelled', async () => {
  const { user } = await openImport()
  await user.click(await screen.findByRole('button', { name: /Hermes · USER\.md/ }))
  const review = await screen.findByRole('dialog', { name: 'Review Hermes USER.md' })

  await user.click(
    within(review).getByRole('button', { name: 'Edit “Name: Sam, a backend engineer in Lisbon”' }),
  )
  const editor = within(review).getByRole('textbox', { name: 'Note' }).closest('form')
  if (editor === null) throw new Error('The editor is not a form.')
  await user.click(within(editor).getByRole('button', { name: 'Cancel' }))

  expect(
    within(review).getByRole('button', { name: 'Edit “Name: Sam, a backend engineer in Lisbon”' }),
  ).toHaveFocus()
})

it('reports skipped and failed notes', async () => {
  api.importMemoryNotes.mockResolvedValue({
    imported: 0,
    skipped: ['Name: Sam, a backend engineer in Lisbon'],
    failed: [
      {
        text: 'Staging deploy token is [REDACTED_GITHUB_TOKEN], rotated monthly',
        reason: 'The disk is full.',
      },
    ],
  })
  const { user } = await openImport()
  await user.click(await screen.findByRole('button', { name: /Hermes · USER\.md/ }))
  const review = await screen.findByRole('dialog', { name: 'Review Hermes USER.md' })
  await user.click(within(review).getByRole('button', { name: 'Import 2 notes' }))

  const done = await screen.findByRole('dialog', { name: 'Notes imported' })
  expect(within(done).getByRole('status')).toHaveTextContent(
    'Imported 0 notes, skipped 1 already in your notes, 1 failed.',
  )
  expect(within(done).getByRole('alert')).toHaveTextContent(
    '“Staging deploy token is [REDACTED_GITHUB_TOKEN], rotated monthly”: The disk is full.',
  )
})

it('reviews a chosen Markdown file, and does nothing when the dialog is cancelled', async () => {
  const { user, dialog } = await openImport()
  await user.click(within(dialog).getByRole('button', { name: 'Choose a file…' }))
  expect(api.chooseMemoryImportFile).toHaveBeenCalledOnce()
  expect(api.previewMemoryImport).not.toHaveBeenCalled()

  api.chooseMemoryImportFile.mockResolvedValue({ name: 'codex.md', text: '- Uses fish\n' })
  api.previewMemoryImport.mockResolvedValue({
    kind: 'drafts',
    origin: 'codex.md',
    drafts: [{ text: 'Uses fish', details: 'Section: Directives' }],
  })
  await user.click(within(dialog).getByRole('button', { name: 'Choose a file…' }))

  expect(api.previewMemoryImport).toHaveBeenCalledWith({
    kind: 'chosen',
    name: 'codex.md',
    text: '- Uses fish\n',
  })
  const review = await screen.findByRole('dialog', { name: 'Review codex.md' })
  expect(draft(review, 'Uses fish')).toBeChecked()
})

it('says why a file cannot be reviewed and stays on the list', async () => {
  api.previewMemoryImport.mockResolvedValue({
    kind: 'unavailable',
    reason: 'This file is no longer there. Choose another.',
  })
  const { user, dialog } = await openImport()
  await user.click(within(dialog).getByRole('button', { name: /OpenClaw · MEMORY\.md/ }))

  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'This file is no longer there. Choose another.',
  )
  expect(within(dialog).getByRole('list', { name: 'Memory files found' })).toBeInTheDocument()
})
