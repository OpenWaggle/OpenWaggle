import type { ExtensionBuildPlanView, ExtensionPackageSummary } from '@shared/types/extensions'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

vi.mock('@/shared/lib/ipc', async () => {
  const support = await import('./extensions-page-test-support')
  return { api: support.fakeExtensionsApi }
})

vi.mock('@/features/settings/hooks/useSettings', () => ({
  usePreferences: () => ({
    settings: {
      projectPath: '/tmp/project',
      recentProjects: ['/tmp/other-project'],
      projectDisplayNames: {},
    },
  }),
}))

vi.mock('@/features/sessions/hooks', () => ({
  useSessions: () => ({ sessions: [{ projectPath: '/tmp/session-project' }] }),
}))

import { ExtensionsSection } from '../sections/ExtensionsSection'
import { RUNNING_LIFECYCLE } from './extension-lifecycle-view-fixtures'
import {
  fakeExtensionsApi,
  installedPackage,
  resetExtensionsHost,
} from './extensions-page-test-support'

const LOCAL_BUILD_PLAN = {
  installSource: 'local-build',
  command: 'bun run build',
  outputCount: 1,
  buildRequired: true,
  built: false,
  inputHash: 'build-plan-hash',
} satisfies ExtensionBuildPlanView

const PENDING = installedPackage('builder', {
  buildPlan: LOCAL_BUILD_PLAN,
  lifecycle: { ...RUNNING_LIFECYCLE, running: false },
})
const BUILT = installedPackage('builder', {
  buildPlan: { ...LOCAL_BUILD_PLAN, built: true },
  lifecycle: { ...RUNNING_LIFECYCLE, buildStatus: 'succeeded' },
})
const BUILD_FAILED = installedPackage('builder', {
  buildPlan: LOCAL_BUILD_PLAN,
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
const LOAD_FAILED = installedPackage('builder', {
  lifecycle: {
    ...RUNNING_LIFECYCLE,
    running: false,
    loadFailed: true,
    diagnostics: [
      { severity: 'error', code: 'runtime-load-failed', message: 'main.js threw on load.' },
    ],
  },
})

async function openDetails(extensionPackage: ExtensionPackageSummary) {
  resetExtensionsHost({ packages: [extensionPackage] })
  renderWithQueryClient(<ExtensionsSection />)
  fireEvent.click(await screen.findByRole('button', { name: 'Show details of builder name' }))
  return screen.getByRole('region', { name: 'Details of builder name' })
}

describe('ExtensionsSection details', () => {
  beforeEach(() => {
    resetExtensionsHost()
  })

  it.each([
    ['waiting for its automatic build', PENDING, ['Builds when it next loads', 'Not running']],
    ['built', BUILT, ['Built', 'Running']],
    [
      'whose build failed',
      BUILD_FAILED,
      ['Build failed', 'stderr: missing artifact', ': Build command failed with exit code 1.'],
    ],
    ['whose files failed to load', LOAD_FAILED, [': main.js threw on load.']],
  ])('shows an extension %s, with nothing to approve', async (_state, extensionPackage, texts) => {
    const details = await openDetails(extensionPackage)
    for (const text of texts) expect(within(details).getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Approve|^Trust|^Reload/u })).toBeNull()
  })

  it('reads the selected, recent and Session projects, and groups by the projects the Host names', async () => {
    resetExtensionsHost({
      packages: [
        installedPackage('here', {
          scope: { kind: 'project', label: 'Project', projectPath: '/tmp/project' },
        }),
      ],
    })
    renderWithQueryClient(<ExtensionsSection />)

    expect(await screen.findByRole('region', { name: 'project' })).toBeInTheDocument()
    expect(fakeExtensionsApi.listExtensionPackages).toHaveBeenCalledWith({
      projectPaths: ['/tmp/project', '/tmp/other-project', '/tmp/session-project'],
    })
    // A project with nothing installed gets no group of its own.
    expect(screen.queryByRole('region', { name: 'other-project' })).toBeNull()
  })

  it('shows the contribution registry’s own failures', async () => {
    resetExtensionsHost({
      packages: [installedPackage('builder')],
      registry: {
        projectPaths: ['/tmp/project'],
        entries: [],
        diagnostics: [
          {
            severity: 'error',
            code: 'contribution-registration-failed',
            message: 'Extension contribution registry build failed.',
          },
        ],
      },
    })
    renderWithQueryClient(<ExtensionsSection />)

    const section = await screen.findByRole('region', {
      name: 'Extension contribution registry diagnostics',
    })
    expect(
      within(section).getByText(': Extension contribution registry build failed.'),
    ).toBeInTheDocument()
  })
})
