import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_MEMORY_VAULT_SETTINGS } from '@shared/types/memory'
import { beforeEach, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { createApi, option, useVault, VAULT } from './memory-provider.test-support'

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

it('is one tab stop: arrow keys only move focus, and Space or Enter chooses', async () => {
  useVault(VAULT)
  const user = userEvent.setup()
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })
  const builtIn = option('OpenWaggle \\(built-in\\)')
  const vault = option('Obsidian vault')
  expect(vault).toHaveAttribute('tabindex', '0')
  expect(builtIn).toHaveAttribute('tabindex', '-1')

  vault.focus()
  await user.keyboard('{ArrowDown}')

  // Arrows wrap and move focus and the tab stop, but choose nothing and ask nothing.
  expect(builtIn).toHaveFocus()
  expect(builtIn).toHaveAttribute('tabindex', '0')
  expect(vault).toHaveAttribute('tabindex', '-1')
  expect(vault).toHaveAttribute('aria-checked', 'true')
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.keyboard('{End}')
  expect(vault).toHaveFocus()
  await user.keyboard('{Home}')
  expect(builtIn).toHaveFocus()
  expect(api.getMemoryProviderNotesCount).not.toHaveBeenCalled()

  await user.keyboard(' ')
  const spaceDialog = await screen.findByRole('dialog', {
    name: 'Copy your 3 notes into OpenWaggle?',
  })
  await user.click(within(spaceDialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()

  builtIn.focus()
  await user.keyboard('{Enter}')
  expect(
    await screen.findByRole('dialog', { name: 'Copy your 3 notes into OpenWaggle?' }),
  ).toBeInTheDocument()
  expect(api.getMemoryProviderNotesCount).toHaveBeenCalledTimes(2)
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

// PR #650 review: a copy that worked followed by a switch that failed read "Nothing could be copied".
it('says the notes were copied and the switch was not saved, with why, when saving the switch fails', async () => {
  useVault(VAULT)
  api.updateSettings.mockResolvedValue({ ok: false, error: 'The settings file is read-only.' })
  renderWithQueryClient(<MemorySection />)
  await screen.findByRole('region', { name: 'Always loaded' })

  fireEvent.click(option('OpenWaggle'))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Copy' }))

  const report = await screen.findByRole('dialog', {
    name: 'Notes copied, but the switch was not saved',
  })
  expect(within(report).getByRole('status')).toHaveTextContent(
    'Copied 2 notes, skipped 1 already there, 1 failed. The switch to OpenWaggle could not be saved: The settings file is read-only. Notes are still kept in your Obsidian vault; choose OpenWaggle again.',
  )
  expect(within(report).queryByText(/Nothing could be copied/)).toBeNull()
  fireEvent.click(within(report).getByRole('button', { name: 'Done' }))
  expect(option('Obsidian vault')).toHaveTextContent('In use')
})
