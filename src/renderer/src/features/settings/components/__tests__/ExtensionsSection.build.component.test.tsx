import type { ExtensionBuildPlanView, ExtensionManagerView } from '@shared/types/extensions'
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

const LOCAL_BUILD_PLAN = {
  installSource: 'local-build',
  command: 'pnpm build',
  outputCount: 1,
  buildRequired: true,
  built: false,
  inputHash: 'build-plan-hash',
} satisfies ExtensionBuildPlanView

const LOCAL_BUILD_PACKAGE: ExtensionManagerView['packages'][number] = {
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
  buildPlan: LOCAL_BUILD_PLAN,
  contentHash: '1234567890abcdef',
  sdkCompatibility: {
    hostVersion: '0.1.0',
    requiredRange: '>=0.1.0 <0.2.0',
    compatible: true,
  },
  lifecycle: { ...RUNNING_LIFECYCLE, running: false },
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

function viewWith(packageView: ExtensionManagerView['packages'][number]) {
  return {
    projectPath: '/tmp/project',
    projectPaths: ['/tmp/project'],
    packages: [packageView],
  } satisfies ExtensionManagerView
}

const PENDING_VIEW = viewWith(LOCAL_BUILD_PACKAGE)

const BUILT_VIEW = viewWith({
  ...LOCAL_BUILD_PACKAGE,
  buildPlan: { ...LOCAL_BUILD_PLAN, built: true },
  lifecycle: { ...RUNNING_LIFECYCLE, buildStatus: 'succeeded' },
})

const BUILD_FAILED_VIEW = viewWith({
  ...LOCAL_BUILD_PACKAGE,
  lifecycle: {
    ...RUNNING_LIFECYCLE,
    running: false,
    buildStatus: 'failed',
    buildLog: 'stderr: missing artifact',
    diagnostics: [
      {
        severity: 'error',
        code: 'build-failed',
        message: 'Build command failed with exit code 1.',
      },
    ],
  },
})

describe('ExtensionsSection local builds', () => {
  beforeEach(() => {
    listExtensionPackagesMock.mockReset()
  })

  it.each([
    ['waiting for its automatic build', PENDING_VIEW, 'Builds when it next loads'],
    ['built', BUILT_VIEW, 'Built'],
    ['whose build failed', BUILD_FAILED_VIEW, 'Build failed'],
  ])('shows an extension %s with no approval control', async (_state, view, label) => {
    listExtensionPackagesMock.mockResolvedValueOnce(view)

    renderWithQueryClient(<ExtensionsSection />)

    expect(await screen.findByText(label)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument()
  })

  it('shows the log of a failed automatic build', async () => {
    listExtensionPackagesMock.mockResolvedValueOnce(BUILD_FAILED_VIEW)

    renderWithQueryClient(<ExtensionsSection />)

    expect(await screen.findByText('stderr: missing artifact')).toBeInTheDocument()
  })
})
