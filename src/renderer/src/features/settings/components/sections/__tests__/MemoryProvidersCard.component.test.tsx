import type { ExtensionContributionRegistryView } from '@shared/types/extensions'
import type {
  MemoryProvidersUpdate,
  MemoryProvidersUpdateResult,
} from '@shared/types/memory-providers'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { useExtensionsPageRequestStore } from '@/features/settings/state/extensions-page-request-store'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  COMB_ONLY,
  combProvider,
  extensionProvider,
  providersPage,
} from './memory-providers.test-support'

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

import { MemoryProvidersCard } from '../memory/MemoryProvidersCard'

const VAULT = extensionProvider({
  key: 'ext:acme.vault/vault',
  name: 'Obsidian vault',
  extensionId: 'acme.vault',
  description: 'Your own vault. The agent reads your pages.',
  readOnly: true,
  enabled: true,
  settingsSectionId: 'vault.settings',
  status: { state: 'needs-setup', message: 'Choose your vault folder.' },
})
const SQLITE = extensionProvider({
  key: 'ext:mbrandt.sqlite/notes',
  name: 'SQLite Memory',
  extensionId: 'mbrandt.sqlite',
  extensionName: 'Matt Brandt',
  storageKind: 'cloud',
  scopes: ['personal', 'project'],
  status: { state: 'unavailable', message: 'The database file is locked.' },
})
const SLEEPING = extensionProvider({
  key: 'ext:acme.sleep/notes',
  name: 'Sleepy notes',
  extensionId: 'acme.sleep',
  enabled: true,
  registered: false,
  status: { state: 'not-running' },
})
const SEVERAL = providersPage([combProvider(), VAULT, SQLITE, SLEEPING])

const VAULT_SETTINGS: ExtensionContributionRegistryView = {
  projectPaths: [],
  entries: [
    {
      extensionId: 'acme.vault',
      extensionName: 'Obsidian vault',
      extensionVersion: '1.0.0',
      scope: { kind: 'global', label: 'All projects' },
      packagePath: '/Users/me/.openwaggle/extensions/acme.vault',
      manifestPath: '/Users/me/.openwaggle/extensions/acme.vault/openwaggle.extension.json',
      contentHash: 'abcdef',
      projectPaths: [],
      appliesToAllRequestedProjects: true,
      family: 'settingsSections',
      contributionId: 'vault.settings',
      title: 'Vault settings',
      label: 'Vault settings',
      runtime: 'federated-module',
      execution: 'frame',
      entryPath: 'dist/settings.js',
      eligibility: {
        runtimeEnabled: true,
        enabled: true,
        sdkCompatible: true,
        disabledProjectPaths: [],
      },
      diagnostics: [],
    },
  ],
}

function createApi() {
  return {
    listMemoryProviders: vi.fn(() => Promise.resolve(SEVERAL)),
    updateMemoryProviders: vi.fn<
      (update: MemoryProvidersUpdate) => Promise<MemoryProvidersUpdateResult>
    >(() => Promise.resolve({ kind: 'done', page: SEVERAL })),
    listMemoryNotes: vi.fn(() => Promise.resolve({ kind: 'unavailable', reason: 'Not here.' })),
    listExtensionContributions: vi.fn(() => Promise.resolve(VAULT_SETTINGS)),
    registerExtensionFrame: vi.fn((input: { readonly frameId: string }) =>
      Promise.resolve({
        frameUrl: `openwaggle-extension-frame://frame/frames/${input.frameId}/index.html`,
        registrationId: `registration-${input.frameId}`,
      }),
    ),
    unregisterExtensionFrame: vi.fn(() => Promise.resolve(undefined)),
  }
}

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  navigate.mockReset()
  useExtensionsPageRequestStore.setState({ request: null })
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS } })
})

async function renderCard() {
  const user = userEvent.setup()
  renderWithQueryClient(<MemoryProvidersCard combSetup={<p>Comb’s folder</p>} />)
  const card = await screen.findByRole('region', { name: 'Memory providers' })
  await within(card).findByText('Built in')
  return { user, card }
}

/** The provider's row: the list item whose provider name is `name`. */
function row(card: HTMLElement, name: string) {
  const found = within(card)
    .getAllByRole('listitem')
    .find((item) => within(item).queryByText(name, { selector: 'span.font-medium' }) !== null)
  if (found === undefined) throw new Error(`No provider row for ${name}.`)
  return found
}

it('shows each provider with its badges, its status and why it is not ready', async () => {
  const { card } = await renderCard()

  const comb = row(card, 'Comb')
  for (const badge of ['Built in', 'Saves new notes', 'Local', 'Personal and project notes']) {
    expect(within(comb).getByText(badge)).toBeInTheDocument()
  }
  expect(within(comb).getByText('Ready')).toBeInTheDocument()
  expect(within(comb).getByText('Comb’s folder')).toBeInTheDocument()
  expect(within(comb).queryByRole('button', { name: 'Manage in Extensions' })).toBeNull()

  const vault = row(card, 'Obsidian vault')
  expect(within(vault).getByText('Read-only')).toBeInTheDocument()
  expect(within(vault).getByText('Needs setup')).toBeInTheDocument()
  expect(within(vault).getByText('Choose your vault folder.')).toBeInTheDocument()

  const sqlite = row(card, 'SQLite Memory')
  expect(within(sqlite).getByText('Cloud')).toBeInTheDocument()
  expect(within(sqlite).getByText('Unavailable')).toBeInTheDocument()
  expect(within(sqlite).getByText('The database file is locked.')).toBeInTheDocument()

  expect(within(row(card, 'Sleepy notes')).getByText('Not running')).toBeInTheDocument()
})

it('names the extension a provider comes from, in its badge and in its switch', async () => {
  const { card } = await renderCard()

  const sqlite = row(card, 'SQLite Memory')
  expect(within(sqlite).getByText('Extension by Matt Brandt')).toBeInTheDocument()
  expect(
    within(sqlite).getByRole('switch', { name: 'SQLite Memory, extension by Matt Brandt' }),
  ).toBeInTheDocument()
  expect(within(row(card, 'Comb')).getByRole('switch', { name: 'Comb' })).toBeInTheDocument()
})

it('turns a provider on and off, and locks the switch of the one new notes go to', async () => {
  const { user, card } = await renderCard()

  const combSwitch = within(row(card, 'Comb')).getByRole('switch', { name: 'Comb' })
  expect(combSwitch).toHaveAttribute('aria-disabled', 'true')
  const lock = 'New notes are saved here. Choose another place to save before turning it off.'
  expect(combSwitch.parentElement).toHaveAttribute('title', lock)
  expect(combSwitch).toHaveAccessibleDescription(lock)
  expect(
    within(row(card, 'SQLite Memory'))
      .getByRole('switch', { name: /^SQLite Memory/ })
      .getAttribute('aria-describedby'),
  ).toBeNull()
  await user.click(combSwitch)
  expect(api.updateMemoryProviders).not.toHaveBeenCalled()

  await user.click(
    within(row(card, 'SQLite Memory')).getByRole('switch', { name: /^SQLite Memory/ }),
  )
  expect(api.updateMemoryProviders).toHaveBeenCalledWith({
    operation: 'set-enabled',
    providerKey: SQLITE.key,
    enabled: true,
  })
  await user.click(
    within(row(card, 'Obsidian vault')).getByRole('switch', { name: /^Obsidian vault/ }),
  )
  expect(api.updateMemoryProviders).toHaveBeenLastCalledWith({
    operation: 'set-enabled',
    providerKey: VAULT.key,
    enabled: false,
  })
})

it('saves new notes to a read-write provider that is on, and shows why a choice was refused', async () => {
  const { user, card } = await renderCard()
  const select = within(card).getByRole('combobox', { name: 'Save new notes to' })
  // The vault is read-only and SQLite Memory is off: neither can take new notes.
  expect(
    within(select)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Comb', 'Sleepy notes'])
  expect(within(card).getByText(/share the 800-token always-loaded limit/)).toBeInTheDocument()

  api.updateMemoryProviders.mockResolvedValueOnce({
    kind: 'refused',
    message: 'Sleepy notes is not running, so it cannot take notes now.',
  })
  await user.selectOptions(select, SLEEPING.key)

  expect(api.updateMemoryProviders).toHaveBeenCalledWith({
    operation: 'set-destination',
    providerKey: SLEEPING.key,
  })
  expect(await within(card).findByRole('alert')).toHaveTextContent(
    'Sleepy notes is not running, so it cannot take notes now.',
  )
})

it('mounts the extension’s own settings section in its row while the provider is on', async () => {
  const { card } = await renderCard()

  const vault = row(card, 'Obsidian vault')
  expect(await within(vault).findByText('Vault settings')).toBeInTheDocument()
  expect(within(vault).getByTitle('Extension module: Vault settings')).toBeInTheDocument()
  expect(api.listExtensionContributions).toHaveBeenCalledWith({ projectPaths: [] })
})

it('opens Extensions on Browse for memory extensions, or on one extension’s details', async () => {
  const { user, card } = await renderCard()

  await user.click(within(card).getByRole('button', { name: 'Find memory extensions' }))
  expect(navigate).toHaveBeenLastCalledWith({ to: '/pages/$page', params: { page: 'extensions' } })
  expect(useExtensionsPageRequestStore.getState().request).toEqual({
    tab: 'browse',
    filter: 'memory',
  })

  await user.click(
    within(row(card, 'SQLite Memory')).getByRole('button', { name: 'Manage in Extensions' }),
  )
  expect(useExtensionsPageRequestStore.getState().request).toEqual({
    tab: 'installed',
    extensionId: 'mbrandt.sqlite',
  })
})

it('with Comb alone, says where memory extensions show up and offers no choice of where to save', async () => {
  api.listMemoryProviders.mockResolvedValue(COMB_ONLY)
  const { card } = await renderCard()

  expect(
    within(card).getByText(
      'Memory extensions you install show up here, such as the Obsidian vault.',
    ),
  ).toBeInTheDocument()
  expect(within(card).queryByRole('combobox', { name: 'Save new notes to' })).toBeNull()
  expect(within(card).queryByRole('button', { name: 'Copy notes…' })).toBeNull()
  await waitFor(() => expect(api.listExtensionContributions).not.toHaveBeenCalled())
})

// Round-2 review P3: keep a provider toggle focusable while its own save is in flight.
it('keeps the provider switch focusable while saving a toggle change', async () => {
  let resolveSave: ((result: MemoryProvidersUpdateResult) => void) | undefined
  api.updateMemoryProviders.mockImplementationOnce(
    () =>
      new Promise<MemoryProvidersUpdateResult>((resolve) => {
        resolveSave = resolve
      }),
  )
  const { user, card } = await renderCard()
  const sqliteSwitch = within(row(card, 'SQLite Memory')).getByRole('switch', {
    name: /^SQLite Memory/,
  })

  await user.click(sqliteSwitch)

  expect(sqliteSwitch).toHaveAttribute('aria-disabled', 'true')
  expect(sqliteSwitch).not.toBeDisabled()
  resolveSave?.({ kind: 'done', page: SEVERAL })
  await waitFor(() => expect(sqliteSwitch).not.toHaveAttribute('aria-disabled', 'true'))
})
