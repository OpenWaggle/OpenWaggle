import type { ExtensionManagerView } from '@shared/types/extensions'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const {
  listExtensionPackagesMock,
  listExtensionContributionsMock,
  setExtensionEnabledMock,
  setExtensionProjectDisabledMock,
} = vi.hoisted(() => ({
  listExtensionPackagesMock: vi.fn(),
  listExtensionContributionsMock: vi.fn(),
  setExtensionEnabledMock: vi.fn(),
  setExtensionProjectDisabledMock: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listExtensionPackages: listExtensionPackagesMock,
    listExtensionContributions: listExtensionContributionsMock,
    setExtensionEnabled: setExtensionEnabledMock,
    setExtensionProjectDisabled: setExtensionProjectDisabledMock,
    proposeExtensionPackageRemove: vi.fn(),
    applyExtensionPackageRemove: vi.fn(),
    showConfirm: vi.fn(),
    getProviderModels: vi.fn().mockResolvedValue([]),
    updateSettings: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: { projectPath: '/tmp/project', recentProjects: [], projectDisplayNames: {} },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({ sessions: [] }),
}))

import { ExtensionsSection } from '../sections/ExtensionsSection'
import { DISABLED_LIFECYCLE, RUNNING_LIFECYCLE } from './extension-lifecycle-view-fixtures'

type PackageLifecycle = ExtensionManagerView['packages'][number]['lifecycle']

const SAMPLE_PACKAGE: ExtensionManagerView['packages'][number] = {
  id: 'sample-extension',
  scope: { kind: 'project', label: 'Project', projectPath: '/tmp/project' },
  packagePath: '/tmp/project/.openwaggle/extensions/sample-extension',
  repository: null,
  manifestPath: '/tmp/project/.openwaggle/extensions/sample-extension/openwaggle.extension.json',
  manifest: {
    id: 'sample-extension',
    name: 'Sample Extension',
    version: '1.0.0',
    sdkRange: '>=0.1.0 <0.2.0',
    sourceFileCount: 1,
    builtArtifactCount: 1,
    capabilityCount: 1,
    contributionCount: 2,
    piResourceRootCount: 0,
    trustedMain: false,
    trustedRenderer: false,
    runtimeRequirementCount: 0,
  },
  buildPlan: null,
  contentHash: '1234567890abcdef',
  sdkCompatibility: {
    hostVersion: '0.1.0',
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  lifecycle: RUNNING_LIFECYCLE,
  projectOverride: { projectPath: '/tmp/project', disabled: false, updatedAt: null },
  projectOverrides: [{ projectPath: '/tmp/project', disabled: false, updatedAt: null }],
  diagnostics: [],
}

function viewWithPackage(packageView: ExtensionManagerView['packages'][number]) {
  return {
    projectPath: '/tmp/project',
    projectPaths: ['/tmp/project'],
    packages: [packageView],
  } satisfies ExtensionManagerView
}

function packageWithLifecycle(lifecycle: PackageLifecycle) {
  return { ...SAMPLE_PACKAGE, lifecycle }
}

const RUNNING_VIEW = viewWithPackage(SAMPLE_PACKAGE)
const DISABLED_VIEW = viewWithPackage(packageWithLifecycle(DISABLED_LIFECYCLE))
const PROJECT_DISABLED_VIEW = viewWithPackage({
  ...SAMPLE_PACKAGE,
  lifecycle: { ...RUNNING_LIFECYCLE, running: false },
  projectOverride: { projectPath: '/tmp/project', disabled: true, updatedAt: 3000 },
  projectOverrides: [{ projectPath: '/tmp/project', disabled: true, updatedAt: 3000 }],
})

describe('ExtensionsSection lifecycle controls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listExtensionContributionsMock.mockResolvedValue({
      projectPaths: ['/tmp/project'],
      entries: [],
    })
  })

  it('shows a found extension running, with no Trust, Reload or approval step', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(RUNNING_VIEW)

    renderWithQueryClient(<ExtensionsSection />)

    expect(await screen.findByText('Running')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Disable Sample Extension' })).toBeEnabled()
    expect(screen.getByText(/at your own risk/)).toBeInTheDocument()
    for (const name of [/^Trust /, /^Untrust /, /^Reload /, /^Approve /]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('turns a running extension off from settings', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(RUNNING_VIEW)
    setExtensionEnabledMock.mockResolvedValueOnce(DISABLED_VIEW)

    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Disable Sample Extension' }))

    await waitFor(() => {
      expect(setExtensionEnabledMock).toHaveBeenCalledWith({
        extensionId: 'sample-extension',
        scope: { kind: 'project', projectPath: '/tmp/project' },
        viewProjectPaths: ['/tmp/project'],
        enabled: false,
      })
    })
    expect(await screen.findByText('Disabled')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enable Sample Extension' })).toBeEnabled()
  })

  it('shows a mutation error without leaking a rejected click promise', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(DISABLED_VIEW)
    setExtensionEnabledMock.mockRejectedValueOnce(new Error('Enable failed'))

    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: 'Enable Sample Extension' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Enable failed')
    expect(screen.getByRole('button', { name: 'Enable Sample Extension' })).toBeInTheDocument()
  })

  it('disables an extension only for the selected project', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(RUNNING_VIEW)
    setExtensionProjectDisabledMock.mockResolvedValueOnce(PROJECT_DISABLED_VIEW)

    renderWithQueryClient(<ExtensionsSection />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Disable for project Sample Extension' }),
    )

    await waitFor(() => {
      expect(setExtensionProjectDisabledMock).toHaveBeenCalledWith({
        extensionId: 'sample-extension',
        scope: { kind: 'project', projectPath: '/tmp/project' },
        viewProjectPaths: ['/tmp/project'],
        projectPath: '/tmp/project',
        disabled: true,
      })
    })
    expect(await screen.findByText('Project disabled')).toBeInTheDocument()
    expect(screen.getByText('Not running')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Enable for project Sample Extension' }),
    ).toBeInTheDocument()
  })
})
