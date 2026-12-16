import { fireEvent, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ENV_ANTHROPIC } from '@/test-utils/first-run-fixtures'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    detectOllama: vi.fn(),
    connectOllama: vi.fn(),
    prepareSampleProject: vi.fn(),
    setEnabledModels: vi.fn(),
    getProviderModels: vi.fn(),
    getAuthAccountInfos: vi.fn(),
    startOAuth: vi.fn(),
    getUsageStatisticsHeardFromQuestion: vi.fn(),
    answerUsageStatisticsHeardFrom: vi.fn(),
    previewMcpImports: vi.fn(),
    applyMcpImports: vi.fn(),
    updateSettings: vi.fn(),
    discoverAgentDefinitionImports: vi.fn(),
    manageAgentDefinitions: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

import { usePreferencesStore } from '@/features/settings'
import {
  dialog,
  moveTo,
  pageTitle,
  renderWelcome,
  resetFirstRun,
  SETTINGS_VIEW_IMPORT_TIMEOUT_MS,
  showProviders,
} from './first-run-dialog.test-harness'

const GITHUB_SERVER = {
  source: 'codex',
  sourcePath: '/Users/ada/.codex/config.toml',
  suggestedTarget: 'global',
  name: 'github',
  targetName: 'github',
  target: 'npx -y @modelcontextprotocol/server-github',
  fingerprint: 'fp-github',
  warnings: [],
  status: 'new',
}
const POSTGRES_SERVER = {
  ...GITHUB_SERVER,
  source: 'cursor',
  sourcePath: '/Users/ada/.cursor/mcp.json',
  name: 'postgres',
  targetName: 'postgres',
  target: 'npx -y @modelcontextprotocol/server-postgres',
  fingerprint: 'fp-postgres',
}

/** A found Codex agent, planned for the user scope. */
function agentPlan(
  name: string,
  review: { readonly needsReview: boolean; readonly reviewReasons?: readonly string[] },
) {
  return {
    schemaVersion: 1,
    sourceTool: 'codex',
    sourcePath: `/Users/ada/.codex/agents/${name}.toml`,
    sourceDigest: `digest-${name}`,
    targetScope: 'user',
    destinationPath: `/Users/ada/.openwaggle/agents/${name}.md`,
    status: 'ready',
    fields: [],
    diagnostics: [],
    document: { schemaVersion: 1, name, description: `The ${name} agent`, instructions: 'Work.' },
    needsReview: review.needsReview,
    reviewReasons: review.reviewReasons ?? [],
  }
}

describe('the first-run dialog: its Bring your setup page', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => resetFirstRun(apiMock))

  it('imports the MCP servers left checked, into the global file, on Next', async () => {
    apiMock.previewMcpImports.mockResolvedValue({
      candidates: [
        GITHUB_SERVER,
        POSTGRES_SERVER,
        { ...GITHUB_SERVER, fingerprint: 'old', status: 'imported' },
      ],
      unavailableSources: [],
      errors: [],
    })
    apiMock.applyMcpImports.mockResolvedValue({
      imported: [],
      skipped: [],
      secrets: [],
      existingSecrets: [],
      view: { files: [], servers: [] },
    })
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()
    await moveTo('3. Bring your setup')
    const modal = await dialog()

    expect(await within(modal).findByRole('checkbox', { name: /github/u })).toBeChecked()
    expect(within(modal).getAllByRole('checkbox')).toHaveLength(2)
    fireEvent.click(within(modal).getByRole('checkbox', { name: /postgres/u }))
    fireEvent.click(within(modal).getByRole('button', { name: 'Import 1 and continue' }))

    await waitFor(async () => expect(await pageTitle()).toBe('4. Choose a project'))
    expect(apiMock.applyMcpImports).toHaveBeenCalledExactlyOnceWith({
      projectPath: null,
      fingerprints: ['fp-github'],
      target: 'global',
      conflictPolicy: 'rename',
    })
  })

  it('stays on the page and says why when the import fails', async () => {
    apiMock.previewMcpImports.mockResolvedValue({
      candidates: [GITHUB_SERVER],
      unavailableSources: [],
      errors: [],
    })
    apiMock.applyMcpImports.mockRejectedValue(new Error('global MCP file is read-only'))
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()
    await moveTo('3. Bring your setup')
    const modal = await dialog()

    fireEvent.click(await within(modal).findByRole('button', { name: 'Import 1 and continue' }))

    expect(await within(modal).findByRole('alert')).toHaveTextContent('read-only')
    expect(await pageTitle()).toBe('3. Bring your setup')
  })

  it('imports the checked agent definitions into the user scope, leaving one that needs review unchecked', async () => {
    apiMock.discoverAgentDefinitionImports.mockResolvedValue({
      plans: [
        agentPlan('reviewer', { needsReview: false }),
        agentPlan('deployer', {
          needsReview: true,
          reviewReasons: ['Its tool list could not be translated, so it gets no tools.'],
        }),
        { ...agentPlan('existing', { needsReview: true }), status: 'conflict' },
      ],
      errors: [],
      truncated: false,
    })
    apiMock.manageAgentDefinitions.mockResolvedValue({
      operation: 'import-apply',
      name: 'reviewer',
      scope: 'user',
      destinationPath: '/Users/ada/.openwaggle/agents/reviewer.md',
    })
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()
    await moveTo('3. Bring your setup')
    const modal = await dialog()

    expect(await within(modal).findByRole('checkbox', { name: /reviewer/u })).toBeChecked()
    expect(within(modal).getByRole('checkbox', { name: /deployer/u })).not.toBeChecked()
    expect(within(modal).getByText(/Needs review: Its tool list/u)).toBeInTheDocument()
    expect(within(modal).queryByRole('checkbox', { name: /existing/u })).toBeNull()
    fireEvent.click(within(modal).getByRole('button', { name: 'Import 1 and continue' }))

    await waitFor(async () => expect(await pageTitle()).toBe('4. Choose a project'))
    expect(apiMock.manageAgentDefinitions).toHaveBeenCalledExactlyOnceWith({
      operation: 'import-apply',
      sourcePath: '/Users/ada/.codex/agents/reviewer.toml',
      sourceTool: 'codex',
      targetScope: 'user',
      expectedSourceDigest: 'digest-reviewer',
    })
  })

  it('imports servers and agents in one click, and an agent that fails fails alone', async () => {
    apiMock.previewMcpImports.mockResolvedValue({
      candidates: [GITHUB_SERVER],
      unavailableSources: [],
      errors: [],
    })
    apiMock.applyMcpImports.mockResolvedValue({
      imported: [],
      skipped: [],
      secrets: [],
      existingSecrets: [],
      view: { files: [], servers: [] },
    })
    apiMock.discoverAgentDefinitionImports.mockResolvedValue({
      plans: [
        { ...agentPlan('reviewer', { needsReview: false }), sourceName: 'reviewer' },
        agentPlan('deployer', { needsReview: true, reviewReasons: ['Its tools were narrowed.'] }),
      ],
      errors: [],
      truncated: false,
    })
    apiMock.manageAgentDefinitions.mockImplementation(async (command: { sourcePath: string }) => {
      if (command.sourcePath.includes('deployer')) throw new Error('deployer.toml changed')
      return { operation: 'import-apply', name: 'reviewer', scope: 'user', destinationPath: '' }
    })
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()
    await moveTo('3. Bring your setup')
    const modal = await dialog()

    // The person read why and checks the agent that needs review too.
    fireEvent.click(await within(modal).findByRole('checkbox', { name: /deployer/u }))
    fireEvent.click(within(modal).getByRole('button', { name: 'Import 3 and continue' }))

    expect(await within(modal).findByRole('alert')).toHaveTextContent('deployer.toml changed')
    expect(await pageTitle()).toBe('3. Bring your setup')
    expect(apiMock.applyMcpImports).toHaveBeenCalledOnce()
    expect(apiMock.manageAgentDefinitions).toHaveBeenCalledTimes(2)
    expect(apiMock.manageAgentDefinitions).toHaveBeenCalledWith(
      expect.objectContaining({ sourceName: 'reviewer', targetScope: 'user' }),
    )
  })

  it('always asks the approval mode, even when nothing was found', async () => {
    showProviders([ENV_ANTHROPIC])
    await renderWelcome()
    await moveTo('3. Bring your setup')
    const modal = await dialog()

    expect(await within(modal).findByText(/Nothing to bring/u)).toBeInTheDocument()
    expect(within(modal).getByRole('radio', { name: /Ask for Approval/u })).toBeChecked()
    fireEvent.click(within(modal).getByRole('radio', { name: /YOLO \(Full Access\)/u }))

    await waitFor(() =>
      expect(usePreferencesStore.getState().settings.defaultAuthorizationMode).toBe('yolo'),
    )
    expect(within(modal).getByRole('button', { name: 'Next' })).toBeEnabled()
  })
})
