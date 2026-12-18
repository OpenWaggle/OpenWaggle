import type { Settings } from '@shared/types/settings'
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { renderWorkspaceShell } from './workspace-shell-render.test-harness'
import { resetWorkspaceShellStores } from './workspace-shell.test-harness'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getDesktopNativeAdmissionIssue: async () => null,
    listActiveRuns: async () => [],
  }),
}))
// Other features' surfaces, each with its own tests.
vi.mock('@/features/sidebar/components', () => ({ Sidebar: () => <aside>Sidebar</aside> }))
vi.mock('../Header', () => ({ Header: () => <header>Header</header> }))
vi.mock('../right-panel/RightPanelHost', () => ({ RightPanelHost: () => null }))
vi.mock('../useWorkspaceLifecycle', () => ({ useWorkspaceLifecycle: () => undefined }))
vi.mock('../WorkspaceBrowserFloatingPreview', () => ({
  WorkspaceBrowserFloatingPreview: () => null,
}))

const TITLE = 'The agent can now keep notes'

function withMemorySetup(memoryExistingUserSetup: Settings['memoryExistingUserSetup']) {
  usePreferencesStore.setState((state) => ({
    settings: { ...state.settings, memoryExistingUserSetup },
  }))
}

beforeEach(() => resetWorkspaceShellStores())
afterEach(() => resetWorkspaceShellStores())

/** #622 decision 17: only a profile that had Sessions before Memory shipped is asked. */
describe('workspace shell Memory dialog', () => {
  it('asks an existing user once Settings have loaded', async () => {
    withMemorySetup('pending')
    await renderWorkspaceShell('/')

    expect(await screen.findByRole('dialog', { name: TITLE })).toBeInTheDocument()
  })

  it.each(['not-needed', 'answered'] as const)(
    'asks nothing when the setup is %s',
    async (state) => {
      withMemorySetup(state)
      await renderWorkspaceShell('/')

      expect(await screen.findByText('Route content')).toBeInTheDocument()
      expect(screen.queryByRole('dialog', { name: TITLE })).not.toBeInTheDocument()
    },
  )
})
