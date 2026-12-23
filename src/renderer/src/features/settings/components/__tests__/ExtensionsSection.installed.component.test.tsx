import type { ExtensionContributionRegistryEntry } from '@shared/types/extensions'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

vi.mock('@/shared/lib/ipc', async () => {
  const support = await import('./extensions-page-test-support')
  return {
    api: {
      ...support.fakeExtensionsApi,
      registerExtensionFrame: vi.fn(async (input: { readonly frameId: string }) => ({
        frameUrl: `openwaggle-extension-frame://frame/frames/${input.frameId}/index.html`,
        registrationId: `registration-${input.frameId}`,
      })),
      unregisterExtensionFrame: vi.fn(async () => undefined),
    },
  }
})

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: { projectPath: '/tmp/project', recentProjects: [], projectDisplayNames: {} },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({ useSessions: () => ({ sessions: [] }) }))

const settingsSync = vi.hoisted(() => ({ applyChangedSettings: vi.fn(async () => undefined) }))
vi.mock('@/features/settings/state/settings-change-sync', () => settingsSync)

import { ExtensionsSection } from '../sections/ExtensionsSection'
import { DISABLED_LIFECYCLE } from './extension-lifecycle-view-fixtures'
import {
  directoryView,
  extensionsHost,
  fakeExtensionsApi,
  installedPackage,
  listed,
  PROJECT,
  resetExtensionsHost,
} from './extensions-page-test-support'

const QUOTA = installedPackage('quota', {
  requirements: {
    runtime: [
      {
        kind: 'runtime-binary',
        id: 'git',
        label: 'Git CLI',
        resolution: 'diagnostic-only',
        binary: 'git',
      },
    ],
    privileges: [
      {
        kind: 'privileged-network',
        id: 'openwaggle.privilege.network',
        label: 'Network access',
        origins: ['https://api.openrouter.ai'],
        accessModes: ['restricted'],
      },
      {
        kind: 'privileged-capability',
        id: 'openwaggle.storage',
        label: 'Capability: openwaggle.storage',
        capabilityId: 'openwaggle.storage',
      },
    ],
  },
  diagnostics: [{ severity: 'warning', code: 'manifest-json-invalid', message: 'An odd field.' }],
})
const PINNED = installedPackage('pinned', {
  installSource: { kind: 'npm', source: 'npm:pinned@1.0.0', pinned: true },
})
const LOCAL = installedPackage('local', {
  scope: { kind: 'project', label: 'Project', projectPath: PROJECT },
  packagePath: `${PROJECT}/.openwaggle/extensions/local`,
  installSource: null,
  repository: null,
  lifecycle: DISABLED_LIFECYCLE,
})

const SETTINGS_ENTRY: ExtensionContributionRegistryEntry = {
  extensionId: 'quota',
  extensionName: 'quota name',
  extensionVersion: '1.0.0',
  scope: QUOTA.scope,
  packagePath: QUOTA.packagePath,
  manifestPath: QUOTA.manifestPath,
  contentHash: 'abcdef',
  projectPaths: [PROJECT],
  appliesToAllRequestedProjects: true,
  family: 'settingsSections',
  contributionId: 'quota.settings',
  title: 'Quota settings',
  label: 'Quota settings',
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
}

function rowOf(name: string) {
  const toggle = screen.getByRole('button', { name: new RegExp(`details of ${name}$`, 'u') })
  const row = toggle.closest('li')
  if (row === null) throw new Error(`no row for ${name}`)
  return row
}

describe('ExtensionsSection Installed', () => {
  beforeEach(() => {
    settingsSync.applyChangedSettings.mockClear()
    resetExtensionsHost({
      packages: [QUOTA, PINNED, LOCAL],
      directory: directoryView([
        listed('quota', { version: '1.3.0', label: 'verified-publisher' }),
        listed('pinned', { version: '2.0.0', label: 'by-openwaggle' }),
      ]),
      registry: { projectPaths: [PROJECT], entries: [SETTINGS_ENTRY], diagnostics: [] },
    })
  })

  it('lists each scope with compact rows: label, newer version, version, source, use and repository', async () => {
    renderWithQueryClient(<ExtensionsSection />)

    expect(
      await screen.findByRole('tab', { name: 'Installed (3)', selected: true }),
    ).toBeInTheDocument()
    const allProjects = screen.getByRole('region', { name: 'All projects' })
    const project = screen.getByRole('region', { name: 'project' })
    expect(within(project).getByText('local name')).toBeInTheDocument()

    await waitFor(() =>
      expect(within(allProjects).getByText('Update to 1.3.0')).toBeInTheDocument(),
    )
    const quota = rowOf('quota name')
    expect(within(quota).getByText('Verified publisher')).toHaveAttribute(
      'title',
      expect.stringMatching(/Not a code review/u),
    )
    expect(within(quota).getByText('v1.0.0')).toBeInTheDocument()
    expect(within(quota).getByText('from npm')).toBeInTheDocument()
    expect(
      within(quota).getByText('Can use: network api.openrouter.ai, openwaggle.storage'),
    ).toBeInTheDocument()
    fireEvent.click(
      within(quota).getByRole('button', { name: 'Open the repository of quota name' }),
    )
    expect(fakeExtensionsApi.openExternal).toHaveBeenCalledWith('https://github.com/acme/quota')

    // A pinned install keeps its version, so it offers no update.
    const pinned = rowOf('pinned name')
    expect(within(pinned).getByText('By OpenWaggle')).toBeInTheDocument()
    expect(within(pinned).queryByText(/Update to/u)).toBeNull()
    expect(within(pinned).getByText('from npm, pinned')).toBeInTheDocument()

    const local = rowOf('local name')
    expect(within(local).getByText('placed by hand')).toBeInTheDocument()
    expect(within(local).getByText('Off')).toBeInTheDocument()
    expect(within(local).getByText('Uses only its own storage')).toBeInTheDocument()
  })

  // Round-3 review: a zip declaring a listed id showed that entry's label and newer version.
  it('shows no label or newer version for a same-id extension from another source', async () => {
    resetExtensionsHost({
      packages: [
        installedPackage('quota', {
          installSource: { kind: 'zip', source: '/downloads/quota.zip', pinned: false },
        }),
      ],
      directory: directoryView([listed('quota', { version: '1.3.0', label: 'by-openwaggle' })]),
    })
    renderWithQueryClient(<ExtensionsSection />)

    const quota = await screen.findByRole('button', { name: 'Show details of quota name' })
    const row = quota.closest('li')
    if (row === null) throw new Error('no row for quota name')
    expect(within(row).getByText('from a .zip')).toBeInTheDocument()
    expect(within(row).queryByText('By OpenWaggle')).toBeNull()
    expect(within(row).queryByText(/Update to/u)).toBeNull()
  })

  it('opens a row into its details and the extension’s own settings', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show details of quota name' }))

    const details = screen.getByRole('region', { name: 'Details of quota name' })
    expect(within(details).getByText('What quota does.')).toBeInTheDocument()
    expect(within(details).getByText('~/.openwaggle/extensions/quota')).toBeInTheDocument()
    expect(within(details).getByText('npm:quota (npm)')).toBeInTheDocument()
    expect(within(details).getByText('>=0.1.0 <0.2.0')).toBeInTheDocument()
    expect(within(details).getByText('abcdef123456…')).toBeInTheDocument()
    expect(within(details).getByText('Running')).toBeInTheDocument()
    expect(within(details).getByText(/Git CLI/u)).toBeInTheDocument()
    expect(within(details).getByText(': An odd field.')).toBeInTheDocument()
    expect(
      within(details).getByRole('region', { name: 'Extension settings contributions' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide details of quota name' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('turns an extension off with its switch', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    // QA of 5fd648188: the switch was named "quota name on" whatever its state.
    const toggle = await screen.findByRole('switch', { name: 'quota name' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(fakeExtensionsApi.setExtensionEnabled).toHaveBeenCalledWith(
        expect.objectContaining({ extensionId: 'quota', enabled: false }),
      ),
    )
    await waitFor(() => expect(within(rowOf('quota name')).getByText('Off')).toBeInTheDocument())
    expect(screen.getByRole('switch', { name: 'quota name' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })

  // QA of 5fd648188: the switch was natively disabled while saving, which dropped focus to the page.
  it('keeps focus on the switch while its change is saved', async () => {
    const saved = Promise.withResolvers<void>()
    const answer = fakeExtensionsApi.setExtensionEnabled.getMockImplementation()
    fakeExtensionsApi.setExtensionEnabled.mockImplementationOnce(async (input) => {
      await saved.promise
      if (answer === undefined) throw new Error('no fake answer')
      return answer(input)
    })
    renderWithQueryClient(<ExtensionsSection />)
    const toggle = await screen.findByRole('switch', { name: 'quota name' })
    toggle.focus()
    fireEvent.click(toggle)

    await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'true'))
    expect(toggle).not.toBeDisabled()
    expect(toggle).toHaveFocus()
    saved.resolve()
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'false'))
    expect(screen.getByRole('switch', { name: 'quota name' })).toHaveFocus()
  })

  it('updates an extension to the listed version', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Update quota name to 1.3.0' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Updated quota name to 1.3.0.')
    expect(fakeExtensionsApi.updateExtensions).toHaveBeenCalledWith({
      scope: { kind: 'global' },
      extensionId: 'quota',
    })
    await waitFor(() => expect(within(rowOf('quota name')).getByText('v1.3.0')).toBeInTheDocument())
    expect(within(rowOf('quota name')).queryByText(/Update to/u)).toBeNull()
  })

  it('removes an extension after the person confirms, and not before', async () => {
    renderWithQueryClient(<ExtensionsSection />)
    fakeExtensionsApi.showConfirm.mockImplementationOnce(async () => false)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove local name' }))
    await waitFor(() => expect(fakeExtensionsApi.showConfirm).toHaveBeenCalledTimes(1))
    expect(fakeExtensionsApi.uninstallExtension).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Remove local name' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Removed local name.')
    expect(fakeExtensionsApi.uninstallExtension).toHaveBeenCalledWith({
      scope: { kind: 'project', projectPath: PROJECT },
      extensionId: 'local',
    })
    await waitFor(() => expect(screen.queryByText('local name')).toBeNull())
    expect(screen.getByRole('tab', { name: 'Installed (2)' })).toBeInTheDocument()
    // Review round 3: the Host forgot its note link Allows, so this window reads Settings again.
    expect(settingsSync.applyChangedSettings).toHaveBeenCalledOnce()
  })

  it('turns a global extension off for one project from its details', async () => {
    extensionsHost.packages = [
      {
        ...QUOTA,
        projectOverrides: [
          { projectPath: PROJECT, disabled: false, updatedAt: null },
          { projectPath: '/tmp/other', disabled: false, updatedAt: null },
        ],
      },
    ]
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show details of quota name' }))
    fireEvent.click(
      screen.getByRole('button', { name: /Disable for project quota name for project/u }),
    )

    await waitFor(() =>
      expect(fakeExtensionsApi.setExtensionProjectDisabled).toHaveBeenCalledWith(
        expect.objectContaining({ extensionId: 'quota', projectPath: PROJECT, disabled: true }),
      ),
    )
  })

  it('says why an update failed', async () => {
    fakeExtensionsApi.updateExtensions.mockRejectedValueOnce(new Error('npm could not be reached.'))
    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Update quota name to 1.3.0' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('npm could not be reached.')
  })
})
