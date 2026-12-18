import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import {
  AGENT_PAGE,
  createApi,
  JOURNAL_PAGE,
  page,
  useVault,
  USER_PAGE,
  VAULT,
} from './memory-provider.test-support'

const holder = vi.hoisted(() => {
  const value: { api: object } = { api: {} }
  return value
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApiOf(holder),
}))

import { MemorySection } from '../MemorySection'

let api = createApi()

beforeEach(() => {
  api = createApi()
  holder.api = api
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, memoryInChats: true } })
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

it.each([['.obsidian'], ['Notes/.hidden']])(
  'refuses the hidden agent folder %j, which the agent could never read back',
  async (hidden) => {
    useVault(VAULT, [])
    renderWithQueryClient(<MemorySection />)
    const setup = await screen.findByRole('region', { name: 'Obsidian vault setup' })
    const agentFolder = within(setup).getByRole('textbox', { name: "The agent's folder" })

    fireEvent.change(agentFolder, { target: { value: hidden } })
    fireEvent.keyDown(agentFolder, { key: 'Enter' })

    expect(within(setup).getByRole('alert')).toHaveTextContent(
      'Name a folder inside the vault that is not hidden',
    )
    expect(api.updateSettings).not.toHaveBeenCalledWith({
      memoryVault: expect.objectContaining({ agentFolder: hidden }),
    })
  },
)

it("shows the user's vault pages read-only, with Pin and Unpin, and the agent's pages as notes", async () => {
  useVault(VAULT)
  api.listMemoryNotes.mockResolvedValue(
    page({ always: [USER_PAGE], onDemand: [AGENT_PAGE, JOURNAL_PAGE] }),
  )
  renderWithQueryClient(<MemorySection />)

  const always = await screen.findByRole('region', { name: 'Always loaded' })
  expect(within(always).getByText('Read-only')).toBeInTheDocument()
  expect(within(always).getByText('Your page in the vault')).toBeInTheDocument()
  // A page below the top of the vault names its folder, so two Mondays can be told apart.
  expect(screen.getByText('Journal/').parentElement).toHaveTextContent(
    'Your page in the vault in Journal/',
  )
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
