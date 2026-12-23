import type {
  MemoryNoteLinkRequest,
  MemoryNoteLinkResult,
  MemoryNotesPage,
  MemoryNoteView,
} from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { combProvider, extensionProvider, providersPage } from './memory-providers.test-support'

const NOW = Date.now()
const HANDBOOK_KEY = 'ext:memory-notebook/handbook'
const EXTENSION_ID = 'memory-notebook'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { ExtensionAllowedLinks } from '../extensions/ExtensionAllowedLinks'
import { MemorySection } from '../MemorySection'

const TEAM: MemoryNoteView = {
  id: `${HANDBOOK_KEY}:team/friday-demo.md`,
  environmentId: HANDBOOK_KEY,
  text: 'The Friday café demo shows what the handbook team shipped that week.',
  load: 'on-demand',
  createdAt: NOW,
  updatedAt: NOW,
  generatedBy: 'user',
  providerKey: HANDBOOK_KEY,
  readOnly: true,
  folder: 'Team',
  openUrl: 'obsidian://open?vault=Handbook&file=Team%2FFriday%20demo',
  tokens: 20,
  source: { kind: 'none' },
}

const PAGE: MemoryNotesPage = {
  kind: 'loaded',
  scope: { kind: 'personal' },
  folder: { path: '/Users/me/memory/personal', chosen: false },
  alwaysLoaded: { notes: [], tokens: 0, limitTokens: 800, overLimit: 0 },
  onDemand: [TEAM],
  expired: [],
}

const ASK: MemoryNoteLinkResult = {
  kind: 'needs-approval',
  extensionName: 'Memory Notebook',
  scheme: 'obsidian',
}

function createApi() {
  let settings: Settings = DEFAULT_SETTINGS
  return {
    listMemoryNotes: vi.fn(() => Promise.resolve(PAGE)),
    listMemoryProviders: vi.fn(() =>
      Promise.resolve(
        providersPage([
          combProvider(),
          extensionProvider({
            key: HANDBOOK_KEY,
            name: 'Handbook',
            extensionId: EXTENSION_ID,
            readOnly: true,
            enabled: true,
          }),
        ]),
      ),
    ),
    getMemoryActivityCounts: vi.fn(() =>
      Promise.resolve({ days: 30, saved: 0, undone: 0, deleted: 0, edited: 0 }),
    ),
    listExtensionContributions: vi.fn(() => Promise.resolve({ projectPaths: [], entries: [] })),
    openMemoryNoteLink: vi.fn<(request: MemoryNoteLinkRequest) => Promise<MemoryNoteLinkResult>>(
      () => Promise.resolve(ASK),
    ),
    getSettings: vi.fn(() => Promise.resolve(settings)),
    updateSettings: vi.fn((patch: Partial<Settings>) => {
      settings = { ...settings, ...patch }
      return Promise.resolve({ ok: true })
    }),
    setSettings: (next: Settings) => {
      settings = next
    },
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
    isLoaded: true,
  })
})

async function openTeamNote(user: ReturnType<typeof userEvent.setup>) {
  const onDemand = await screen.findByRole('region', { name: 'On demand' })
  const row = within(onDemand).getByText(TEAM.text).closest('li')
  if (row === null) throw new Error('no row for the Team note')
  await user.click(within(row).getByRole('button', { name: 'Open where it is kept' }))
}

it('asks once before an obsidian: link opens, and Cancel opens and remembers nothing', async () => {
  const user = userEvent.setup()
  renderWithQueryClient(<MemorySection />)
  await openTeamNote(user)

  const dialog = await screen.findByRole('dialog', {
    name: 'Memory Notebook wants to open an obsidian: link',
  })
  expect(dialog).toHaveTextContent(
    'Allow links from Memory Notebook to open in other apps (obsidian:)?',
  )
  expect(api.openMemoryNoteLink).toHaveBeenCalledWith({
    scope: { kind: 'personal' },
    noteId: TEAM.id,
  })

  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.openMemoryNoteLink).toHaveBeenCalledTimes(1)
  expect(api.updateSettings).not.toHaveBeenCalled()
})

it('Allow asks the Host to save the answer and open the link, then reads Settings again', async () => {
  const user = userEvent.setup()
  api.openMemoryNoteLink
    .mockResolvedValueOnce(ASK)
    .mockResolvedValueOnce({ kind: 'opened', allowed: true })
  api.setSettings({
    ...DEFAULT_SETTINGS,
    extensionOpenUrlSchemesAllowed: { [EXTENSION_ID]: ['obsidian'] },
  })
  renderWithQueryClient(<MemorySection />)
  await openTeamNote(user)

  const dialog = await screen.findByRole('dialog')
  await user.click(within(dialog).getByRole('button', { name: 'Allow' }))

  expect(api.openMemoryNoteLink).toHaveBeenLastCalledWith({
    scope: { kind: 'personal' },
    noteId: TEAM.id,
    allowScheme: true,
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(usePreferencesStore.getState().settings.extensionOpenUrlSchemesAllowed).toEqual({
      [EXTENSION_ID]: ['obsidian'],
    }),
  )
})

it('shows why a link stays closed', async () => {
  const user = userEvent.setup()
  api.openMemoryNoteLink.mockResolvedValueOnce({
    kind: 'refused',
    message:
      'OpenWaggle does not open this note’s link: its extension does not declare that kind of link.',
  })
  renderWithQueryClient(<MemorySection />)
  await openTeamNote(user)

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'its extension does not declare that kind of link.',
  )
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('lists the schemes the person allowed an extension, and takes one back', async () => {
  const user = userEvent.setup()
  const allowed = { [EXTENSION_ID]: ['obsidian', 'zotero'], other: ['logseq'] }
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, extensionOpenUrlSchemesAllowed: allowed },
  })
  api.setSettings({ ...DEFAULT_SETTINGS, extensionOpenUrlSchemesAllowed: allowed })
  render(<ExtensionAllowedLinks extensionId={EXTENSION_ID} extensionName="Memory Notebook" />)

  const section = screen.getByRole('region', { name: 'Links Memory Notebook may open' })
  expect(within(section).getByText('obsidian:')).toBeVisible()
  await user.click(within(section).getByRole('button', { name: 'Take back obsidian: links' }))

  expect(api.updateSettings).toHaveBeenCalledWith({
    extensionOpenUrlSchemesAllowed: { [EXTENSION_ID]: ['zotero'], other: ['logseq'] },
  })
  await waitFor(() => expect(within(section).queryByText('obsidian:')).toBeNull())
  expect(within(section).getByText('zotero:')).toBeVisible()
})
