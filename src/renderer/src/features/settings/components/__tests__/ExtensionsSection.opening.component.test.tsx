import { screen, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useExtensionsPageRequestStore } from '@/features/settings/state/extensions-page-request-store'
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
  installedPackage,
  listed,
  resetExtensionsHost,
} from './extensions-page-test-support'

beforeEach(() => {
  resetExtensionsHost({
    packages: [installedPackage('gh'), installedPackage('vault')],
    directory: directoryView([
      listed('vault', { name: 'Obsidian vault', category: 'memory' }),
      listed('kanban', { name: 'Kanban Flow', category: 'workflow' }),
    ]),
  })
})

// The Memory page's Find memory extensions and Manage in Extensions open the page this way.
it('opens on Browse with Memory chosen when another page asks, then forgets the request', async () => {
  useExtensionsPageRequestStore.getState().open({ tab: 'browse', filter: 'memory' })
  renderWithQueryClient(<ExtensionsSection />)

  const list = await screen.findByRole('list', { name: 'Listed extensions' })
  expect(screen.getByRole('button', { name: 'Memory' })).toHaveAttribute('aria-pressed', 'true')
  expect(within(list).getByText('Obsidian vault')).toBeInTheDocument()
  expect(within(list).queryByText('Kanban Flow')).toBeNull()
  expect(useExtensionsPageRequestStore.getState().request).toBeNull()
})

it('opens on Installed with the asked extension’s details open', async () => {
  useExtensionsPageRequestStore.getState().open({ tab: 'installed', extensionId: 'vault' })
  renderWithQueryClient(<ExtensionsSection />)

  expect(await screen.findByRole('region', { name: 'Details of vault name' })).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Details of gh name' })).toBeNull()
})
