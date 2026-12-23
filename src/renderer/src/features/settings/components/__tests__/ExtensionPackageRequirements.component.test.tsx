import type { ExtensionPackageSummary } from '@shared/types/extensions'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PackageContributionDetails } from '../sections/ExtensionContributionSummary'
import { ExtensionPackageRequirements } from '../sections/ExtensionPackageRequirements'
import { RUNNING_LIFECYCLE } from './extension-lifecycle-view-fixtures'

const PRIVILEGED_PACKAGE = {
  id: 'privileged-extension',
  scope: {
    kind: 'project',
    label: 'Project',
    projectPath: '/tmp/project',
  },
  packagePath: '/tmp/project/.openwaggle/extensions/privileged-extension',
  repository: null,
  installSource: null,
  manifestPath:
    '/tmp/project/.openwaggle/extensions/privileged-extension/openwaggle.extension.json',
  manifest: {
    id: 'privileged-extension',
    name: 'Privileged Extension',
    version: '1.0.0',
    description: null,
    category: 'other',
    sdkRange: '>=0.1.0 <0.2.0',
    sourceFileCount: 1,
    builtArtifactCount: 2,
    capabilityCount: 1,
    contributionCount: 1,
    memoryProviderCount: 0,
    piResourceRootCount: 0,
    trustedMain: true,
    trustedRenderer: false,
    runtimeRequirementCount: 1,
  },
  buildPlan: null,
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
        kind: 'privileged-capability',
        id: 'openwaggle.storage',
        label: 'Capability: openwaggle.storage',
        capabilityId: 'openwaggle.storage',
        methods: ['get', 'set'],
        scopes: ['project'],
      },
      {
        kind: 'privileged-network',
        id: 'openwaggle.privilege.network',
        label: 'Network access',
        origins: ['https://api.github.com'],
        accessModes: ['restricted'],
      },
      {
        kind: 'privileged-trusted-main',
        id: 'openwaggle.privilege.trusted-main',
        label: 'Code in the main process',
        path: 'dist/main.js',
      },
      {
        kind: 'privileged-local-build',
        id: 'openwaggle.privilege.local-build',
        label: 'Local build step',
        command: 'pnpm build',
        outputCount: 1,
      },
    ],
  },
  contentHash: '1234567890abcdef',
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
} satisfies ExtensionPackageSummary

describe('ExtensionPackageRequirements', () => {
  it('lists what the manifest declares for information, with nothing to consent to', () => {
    render(
      <ExtensionPackageRequirements
        requirements={PRIVILEGED_PACKAGE.requirements}
        displayRoots={['/tmp/project']}
      />,
    )

    expect(screen.getByText('What it declares')).toBeInTheDocument()
    expect(screen.queryByText(/consent/i)).not.toBeInTheDocument()
    expect(screen.getByText('Capability: openwaggle.storage')).toBeInTheDocument()
    expect(
      screen.getByText('Capability openwaggle.storage; methods get, set; scopes project'),
    ).toBeInTheDocument()
    expect(screen.getByText('Network access')).toBeInTheDocument()
    expect(
      screen.getByText('Origins https://api.github.com; access restricted'),
    ).toBeInTheDocument()
    expect(screen.getByText('Code in the main process')).toBeInTheDocument()
    expect(screen.getByText('Main-process entry dist/main.js')).toBeInTheDocument()
    expect(screen.getByText('Local build step')).toBeInTheDocument()
    expect(screen.getByText('Build command pnpm build; outputs 1')).toBeInTheDocument()
    expect(screen.getByText('Git CLI')).toBeInTheDocument()
    expect(screen.getByText('Binary: git')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Trust / })).not.toBeInTheDocument()
  })

  it('lists the note link schemes that open, and each one OpenWaggle ignores (Q66)', () => {
    render(
      <ExtensionPackageRequirements
        requirements={{
          runtime: [],
          privileges: [
            {
              kind: 'privileged-open-url-schemes',
              id: 'openwaggle.privilege.open-url-schemes',
              label: 'Links to other apps',
              schemes: ['obsidian'],
              ignored: ['craft', 'file'],
            },
          ],
        }}
        displayRoots={[]}
      />,
    )

    expect(screen.getByText('Links to other apps')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Opens links in other apps: obsidian:, each once you allow it; ignored: craft; ignored: file',
      ),
    ).toBeInTheDocument()
  })
})

// Hidden QA: the details listed "Settings 1" and no Memory providers, which `trusted.main`
// registers and the contribution registry never lists.
describe('PackageContributionDetails', () => {
  it('counts the Memory providers the manifest declares beside the registry families', () => {
    render(
      <PackageContributionDetails
        summary={{ familyCounts: [{ family: 'settingsSections', count: 1 }], totalCount: 1 }}
        fallbackCount={1}
        memoryProviderCount={2}
      />,
    )

    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByText('Settings 1')).toBeInTheDocument()
    expect(screen.getByText('Memory providers 2')).toBeInTheDocument()
  })
})
