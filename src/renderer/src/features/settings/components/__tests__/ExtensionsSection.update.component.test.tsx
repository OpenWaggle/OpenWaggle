import type { ExtensionManagerView } from '@shared/types/extensions'
import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const { listExtensionPackagesMock } = vi.hoisted(() => ({
  listExtensionPackagesMock: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    listExtensionPackages: listExtensionPackagesMock,
    listExtensionContributions: vi.fn().mockResolvedValue({
      projectPaths: ['/tmp/project'],
      entries: [],
    }),
    setExtensionEnabled: vi.fn(),
    setExtensionProjectDisabled: vi.fn(),
    proposeExtensionPackageRemove: vi.fn(),
    applyExtensionPackageRemove: vi.fn(),
    showConfirm: vi.fn(),
  },
}))

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: {
      projectPath: '/tmp/project',
      recentProjects: [],
      projectDisplayNames: {},
    },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({
    sessions: [],
  }),
}))

import { ExtensionsSection } from '../sections/ExtensionsSection'
import { RUNNING_LIFECYCLE } from './extension-lifecycle-view-fixtures'

const UPDATED_HASH = 'fedcba0987654321'

const samplePackage: ExtensionManagerView['packages'][number] = {
  id: 'sample-extension',
  scope: {
    kind: 'project',
    label: 'Project',
    projectPath: '/tmp/project',
  },
  packagePath: '/tmp/project/.openwaggle/extensions/sample-extension',
  repository: null,
  manifestPath: '/tmp/project/.openwaggle/extensions/sample-extension/openwaggle.extension.json',
  manifest: {
    id: 'sample-extension',
    name: 'Sample Extension',
    version: '1.1.0',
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
  contentHash: UPDATED_HASH,
  sdkCompatibility: {
    hostVersion: '0.1.0',
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  lifecycle: RUNNING_LIFECYCLE,
  projectOverride: {
    projectPath: '/tmp/project',
    disabled: false,
    updatedAt: null,
  },
  projectOverrides: [
    {
      projectPath: '/tmp/project',
      disabled: false,
      updatedAt: null,
    },
  ],
  diagnostics: [],
}

const UPDATED_VIEW: ExtensionManagerView = {
  projectPath: '/tmp/project',
  projectPaths: ['/tmp/project'],
  packages: [samplePackage],
}

describe('ExtensionsSection updates', () => {
  beforeEach(() => {
    listExtensionPackagesMock.mockReset()
  })

  // ADR 0094: changed files apply without a question; there is no update to approve.
  it('shows an extension whose files changed running the new version', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(UPDATED_VIEW)

    renderWithQueryClient(<ExtensionsSection />)

    expect(await screen.findByText('Running')).toBeInTheDocument()
    expect(screen.getByText('1.1.0')).toBeInTheDocument()
    expect(screen.queryByText('Update available')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Approve update/ })).not.toBeInTheDocument()
  })
})
