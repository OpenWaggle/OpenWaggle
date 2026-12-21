import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useExtensionsBrowseStore } from '@/features/settings/state/extensions-browse-store'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

vi.mock('@/shared/lib/ipc', async () => {
  const support = await import('./extensions-page-test-support')
  return { api: support.fakeExtensionsApi }
})

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: { projectPath: '/tmp/project', recentProjects: [], projectDisplayNames: {} },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({ useSessions: () => ({ sessions: [] }) }))

import { ExtensionsSection } from '../sections/ExtensionsSection'
import {
  directoryView,
  extensionsHost,
  fakeExtensionsApi,
  installedPackage,
  listed,
  resetExtensionsHost,
} from './extensions-page-test-support'

const ENTRIES = [
  listed('vault', {
    name: 'Obsidian vault',
    category: 'memory',
    label: 'by-openwaggle',
    stars: 412,
    monthlyDownloads: 8300,
    updatedAt: '2026-12-19T00:00:00Z',
    publishedAt: '2026-12-20T00:00:00Z',
  }),
  listed('kanban', {
    name: 'Kanban Flow',
    category: 'workflow',
    source: { kind: 'git', url: 'https://github.com/naranor/openwaggle-kanban-flow' },
    stars: 1240,
    monthlyDownloads: null,
    updatedAt: '2026-12-15T00:00:00Z',
    publishedAt: '2026-09-03T00:00:00Z',
  }),
  listed('sqlite', {
    name: 'SQLite Memory',
    category: 'memory',
    label: 'verified-publisher',
    stars: 57,
    monthlyDownloads: 1900,
    updatedAt: '2026-11-30T00:00:00Z',
    publishedAt: '2026-11-02T00:00:00Z',
  }),
  listed('gh', {
    name: 'GitHub Issues',
    category: 'workflow',
    stars: 388,
    monthlyDownloads: 12100,
    updatedAt: '2026-12-02T00:00:00Z',
    publishedAt: '2026-06-11T00:00:00Z',
  }),
  listed('odd', { name: 'Odd One', category: 'other', stars: 1, monthlyDownloads: 1 }),
]

function shownNames() {
  const list = screen.getByRole('list', { name: 'Listed extensions' })
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.querySelector('.text-sm')?.textContent)
}

async function openBrowse() {
  renderWithQueryClient(<ExtensionsSection />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Browse' }))
  await screen.findByRole('list', { name: 'Listed extensions' })
}

describe('ExtensionsSection Browse', () => {
  beforeEach(() => {
    useExtensionsBrowseStore.setState({ layout: 'list' })
    resetExtensionsHost({
      packages: [installedPackage('gh')],
      directory: directoryView(ENTRIES),
    })
  })

  it('lists the extensions by stars, with their facts, labels and Installed', async () => {
    await openBrowse()

    expect(shownNames()).toEqual([
      'Kanban Flow',
      'Obsidian vault',
      'GitHub Issues',
      'SQLite Memory',
      'Odd One',
    ])
    const vault = screen.getByText('Obsidian vault').closest('li')
    if (vault === null) throw new Error('no vault row')
    expect(within(vault).getByText('By OpenWaggle')).toBeInTheDocument()
    expect(within(vault).getByLabelText('412 stars')).toHaveTextContent('412')
    expect(within(vault).getByLabelText('8300 downloads a month')).toHaveTextContent('8.3k/mo')
    expect(within(vault).getByText('by acme')).toBeInTheDocument()
    expect(within(vault).getByText('npm')).toBeInTheDocument()
    expect(within(vault).getByText('Memory')).toBeInTheDocument()
    const kanban = screen.getByText('Kanban Flow').closest('li')
    if (kanban === null) throw new Error('no kanban row')
    expect(within(kanban).getByText('GitHub')).toBeInTheDocument()
    expect(within(kanban).queryByLabelText(/downloads a month/u)).toBeNull()
    expect(screen.getByRole('button', { name: 'GitHub Issues is installed' })).toBeDisabled()
    expect(screen.queryByText(/not reviewed/iu)).toBeNull()
  })

  it.each([
    [
      'Most downloaded',
      ['GitHub Issues', 'Obsidian vault', 'SQLite Memory', 'Odd One', 'Kanban Flow'],
    ],
    [
      'Recently updated',
      ['Obsidian vault', 'Kanban Flow', 'GitHub Issues', 'Odd One', 'SQLite Memory'],
    ],
    ['Newest', ['Obsidian vault', 'SQLite Memory', 'Kanban Flow', 'GitHub Issues', 'Odd One']],
    ['A–Z', ['GitHub Issues', 'Kanban Flow', 'Obsidian vault', 'Odd One', 'SQLite Memory']],
  ])('sorts by %s', async (label, expected) => {
    await openBrowse()
    const sort = screen.getByRole('combobox', { name: 'Sort' })
    const option = within(sort).getByRole('option', { name: label })
    fireEvent.change(sort, { target: { value: option.getAttribute('value') } })
    expect(shownNames()).toEqual(expected)
  })

  it('keeps the category chip across sorts and both layouts, and remembers the layout', async () => {
    await openBrowse()
    fireEvent.click(screen.getByRole('button', { name: 'Memory' }))
    expect(screen.getByRole('button', { name: 'Memory' })).toHaveAttribute('aria-pressed', 'true')
    expect(shownNames()).toEqual(['Obsidian vault', 'SQLite Memory'])

    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'name' } })
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }))
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('list', { name: 'Listed extensions' })).toHaveClass('grid')
    expect(shownNames()).toEqual(['Obsidian vault', 'SQLite Memory'])
    expect(useExtensionsBrowseStore.getState().layout).toBe('grid')
    expect(screen.getByRole('button', { name: 'Other' })).toBeInTheDocument()
  })

  it.each([
    ['Obsidian vault', 'npm:vault'],
    ['Kanban Flow', 'https://github.com/naranor/openwaggle-kanban-flow'],
  ])('installs %s from its listed source for every project', async (name, source) => {
    await openBrowse()
    fireEvent.click(screen.getByRole('button', { name: `Install ${name}` }))

    expect(await screen.findByRole('status')).toHaveTextContent(/^Installed /u)
    expect(fakeExtensionsApi.installExtension).toHaveBeenCalledWith({
      source,
      scope: { kind: 'global' },
    })
    expect(await screen.findByRole('button', { name: `${name} is installed` })).toBeDisabled()
    expect(screen.getByRole('tab', { name: 'Installed (2)' })).toBeInTheDocument()
  })

  // Round-3 review: a folder declaring a listed id showed that entry as Installed.
  it('offers Install for an entry whose id only a folder or a fork has installed', async () => {
    resetExtensionsHost({
      packages: [
        installedPackage('vault', {
          installSource: { kind: 'folder', source: '/src/vault', pinned: false },
        }),
        installedPackage('kanban', {
          installSource: { kind: 'git', source: 'git:github.com/mallory/kanban', pinned: false },
        }),
      ],
      directory: directoryView(ENTRIES),
    })
    await openBrowse()

    expect(screen.getByRole('button', { name: 'Install Obsidian vault' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Install Kanban Flow' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /is installed$/u })).toBeNull()
  })

  // Round-4 review: installing over another source's install of the id said "Reinstalled".
  it.each([
    ['a folder', { kind: 'folder' as const, source: '/src/vault', pinned: false }, 'a folder'],
    ['a zip', { kind: 'zip' as const, source: '/tmp/vault.zip', pinned: false }, 'a zip'],
    ['another npm package', { kind: 'npm' as const, source: 'npm:x', pinned: false }, 'npm'],
    ['git', { kind: 'git' as const, source: 'git:github.com/m/vault', pinned: false }, 'git'],
  ])(
    'says what an install replaced when the id came from %s',
    async (_case, installSource, from) => {
      resetExtensionsHost({
        packages: [installedPackage('vault', { installSource })],
        directory: directoryView(ENTRIES),
      })
      await openBrowse()
      fireEvent.click(screen.getByRole('button', { name: 'Install Obsidian vault' }))

      expect(await screen.findByRole('status')).toHaveTextContent(
        `Replaced vault name, which was installed from ${from}.`,
      )
      expect(screen.getByRole('tab', { name: 'Installed (1)' })).toBeInTheDocument()
    },
  )

  // Round-3 review: Browse rendered every listed entry at once.
  it('shows 60 entries at a time, and starts again at 60 on another chip', async () => {
    const many = Array.from({ length: 130 }, (_, index) =>
      listed(`ext-${String(index).padStart(3, '0')}`, {
        category: index % 2 === 0 ? 'workflow' : 'memory',
        stars: 1000 - index,
      }),
    )
    resetExtensionsHost({ directory: directoryView(many) })
    await openBrowse()

    expect(shownNames()).toHaveLength(60)
    expect(shownNames()[0]).toBe('ext-000 name')
    fireEvent.click(screen.getByRole('button', { name: 'Show 60 more' }))
    expect(shownNames()).toHaveLength(120)
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }))
    expect(shownNames()).toHaveLength(130)
    expect(screen.queryByRole('button', { name: /^Show \d+ more$/u })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Memory' }))
    expect(shownNames()).toHaveLength(60)
    expect(screen.getByRole('button', { name: 'Show 5 more' })).toBeInTheDocument()
  })

  // QA of 5fd648188: the tabs did not answer the arrow keys of the WAI-ARIA tabs pattern.
  it('moves between Installed and Browse with the arrow keys, Home and End', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    const installed = await screen.findByRole('tab', { name: 'Installed (1)' })
    const browse = screen.getByRole('tab', { name: 'Browse' })
    expect(installed).toHaveAttribute('tabindex', '0')
    expect(browse).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(installed, { key: 'ArrowRight' })
    expect(browse).toHaveFocus()
    expect(browse).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(browse, { key: 'ArrowRight' })
    expect(installed).toHaveFocus()
    expect(installed).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(installed, { key: 'ArrowLeft' })
    expect(browse).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(browse, { key: 'Home' })
    expect(installed).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(installed, { key: 'End' })
    expect(browse).toHaveFocus()
  })

  it('says when the list is the shipped copy, and fetches it again on demand', async () => {
    resetExtensionsHost({
      directory: directoryView(ENTRIES, {
        origin: 'snapshot',
        fetchedAt: null,
        refreshError: 'Could not reach openwaggle.ai',
      }),
    })
    await openBrowse()
    expect(screen.getByRole('status')).toHaveTextContent(/list that shipped with OpenWaggle/u)

    fireEvent.click(screen.getByRole('button', { name: 'Check for new extensions' }))
    await waitFor(() =>
      expect(fakeExtensionsApi.getExtensionDirectory).toHaveBeenLastCalledWith({ refresh: true }),
    )
  })

  it.each(['list', 'grid'] as const)('reports an entry from the %s on GitHub', async (layout) => {
    useExtensionsBrowseStore.setState({ layout })
    await openBrowse()
    const report = screen.getByRole('button', { name: 'Report Kanban Flow' })
    report.focus()
    expect(report).toHaveFocus()
    fireEvent.click(report)
    expect(fakeExtensionsApi.openExternal).toHaveBeenCalledWith(
      'https://github.com/OpenWaggle/OpenWaggle/issues/new?template=extension-report.yml' +
        '&title=%5BExtension%20report%5D%20Kanban%20Flow&extension-id=kanban' +
        '&repository=https%3A%2F%2Fgithub.com%2Facme%2Fkanban&version=1.0.0',
    )
    expect(screen.getAllByRole('button', { name: /^Report / })).toHaveLength(ENTRIES.length)
  })

  it('tells the Host when Browse is shown, and not before, keeping the list it shows', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    await screen.findByRole('tab', { name: 'Installed (1)', selected: true })
    expect(fakeExtensionsApi.getExtensionDirectory).not.toHaveBeenCalledWith({ browsing: true })
    extensionsHost.directory = directoryView([])
    fireEvent.click(screen.getByRole('tab', { name: 'Browse' }))
    await waitFor(() =>
      expect(fakeExtensionsApi.getExtensionDirectory).toHaveBeenCalledWith({ browsing: true }),
    )
    await fakeExtensionsApi.getExtensionDirectory.mock.results.at(-1)?.value
    // Short review 2 of #675: the Browse read's answer replaced the list in the query, even a
    // newer one that Check for new extensions had fetched.
    expect(shownNames()).toHaveLength(ENTRIES.length)
  })

  it('links to pi.dev/packages for Pi packages', async () => {
    await openBrowse()
    const link = screen.getByRole('button', { name: 'pi.dev/packages' })
    // QA of 5fd648188: the link and the full stop were flex items, with a gap between them.
    expect(link.parentElement?.tagName).toBe('SPAN')
    expect(link.parentElement?.textContent).toBe(
      'Looking for Pi packages? They are listed on pi.dev/packages.',
    )
    fireEvent.click(link)
    expect(fakeExtensionsApi.openExternal).toHaveBeenCalledWith('https://pi.dev/packages')
  })

  it('says when nothing is listed yet', async () => {
    resetExtensionsHost({ directory: directoryView([]) })
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Browse' }))
    expect(await screen.findByText('No extensions are listed yet.')).toBeInTheDocument()
  })
})
