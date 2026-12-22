import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type {
  ExtensionContributionRegistryEntry,
  ExtensionContributionRegistryView,
} from '@shared/types/extensions'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PanelErrorBoundary } from '@/shared/ui/PanelErrorBoundary'
import type { ChatComposerSectionState } from '../../model'
import type * as ExtensionDialogsModule from '../ChatComposerExtensionDialogs'

const installHostSpy = vi.fn()
let failNextHostInstall = false

vi.mock('../ChatComposerExtensionDialogs', async (importOriginal) => {
  const real = await importOriginal<typeof ExtensionDialogsModule>()
  return {
    ...real,
    installChatComposerExtensionDialogsHost: (
      ...args: Parameters<typeof real.installChatComposerExtensionDialogsHost>
    ) => {
      installHostSpy(...args)
      if (failNextHostInstall) {
        failNextHostInstall = false
        throw new Error('Extension dialogs chunk failed to load')
      }
      return real.installChatComposerExtensionDialogsHost(...args)
    },
  }
})

import { ChatComposerDock } from '../ChatComposerDock'

const SESSION_ID = SessionId('session-1')
const PROJECT_PATH = '/test/project'

const INTERACTION: AgentLoopInteraction = {
  interactionId: 'interaction-1',
  sessionId: SESSION_ID,
  runId: 'run-1',
  kind: 'confirm',
  source: 'pi-ui',
  purpose: 'authorization',
  title: 'Approve pull request',
  message: 'Review before merging.',
  createdAt: 1,
  scopeKey: {
    requester: 'Project Actions',
    requesterId: 'openwaggle:project-actions',
    capability: 'actions.execute',
    resource: 'action-1',
  },
}

const DIALOG_ENTRY: ExtensionContributionRegistryEntry = {
  extensionId: 'github-fixture',
  extensionName: 'GitHub Fixture',
  extensionVersion: '1.0.0',
  scope: {
    kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
    label: 'Project',
    projectPath: PROJECT_PATH,
  },
  packagePath: `${PROJECT_PATH}/.openwaggle/extensions/github-fixture`,
  manifestPath: `${PROJECT_PATH}/.openwaggle/extensions/github-fixture/openwaggle.extension.json`,
  contentHash: 'abcdef',
  projectPaths: [PROJECT_PATH],
  appliesToAllRequestedProjects: true,
  family: OPENWAGGLE_EXTENSION.CONTRIBUTION_FAMILY.DIALOGS,
  contributionId: 'github.approval-dialog',
  title: 'GitHub approval dialog',
  label: 'GitHub approval dialog',
  runtime: OPENWAGGLE_EXTENSION.CONTRIBUTION_RUNTIME.FEDERATED_MODULE,
  execution: OPENWAGGLE_EXTENSION.EXECUTION_PLACEMENT.HOST_RENDERER,
  entryPath: 'dist/dialog.js',
  matches: { interactionKinds: ['confirm'] },
  eligibility: {
    runtimeEnabled: true,
    enabled: true,
    sdkCompatible: true,
    disabledProjectPaths: [],
  },
  diagnostics: [],
}

const REGISTRY: ExtensionContributionRegistryView = {
  projectPaths: [PROJECT_PATH],
  entries: [DIALOG_ENTRY],
}

function makeSection() {
  return fromPartial<ChatComposerSectionState>({
    activeSessionId: SESSION_ID,
    status: 'ready',
    session: { projectPath: PROJECT_PATH },
    onSkipBranchSummary: vi.fn(),
    onSummarizeBranch: vi.fn(),
    onStartCustomBranchSummary: vi.fn(),
    onCancelBranchSummary: vi.fn(),
    onSteer: vi.fn(),
    onToast: vi.fn(),
  })
}

describe('ChatComposerDock lazy extension dialogs error boundary and retry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    failNextHostInstall = false
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Regression guard (PR #713 round 2 P2): a rejected dynamic import of ChatComposerExtensionDialogs
  // must be caught by its local PanelErrorBoundary without tearing down the parent Composer boundary,
  // and clicking Retry must recreate the lazy loader instead of replaying the cached rejection.
  it('isolates a chunk-load failure from the parent Composer boundary and retries with a fresh lazy loader', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    failNextHostInstall = true

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <PanelErrorBoundary name="Composer">
          <ChatComposerDock
            agentInteractions={[INTERACTION]}
            canSteer={false}
            extensionProjectPaths={[PROJECT_PATH]}
            extensionRegistry={REGISTRY}
            onRespondAgentInteraction={vi.fn(() => Promise.resolve())}
            section={makeSection()}
          />
          <div data-testid="base-composer">Base composer stays mounted</div>
        </PanelErrorBoundary>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Extension dialogs panel error')).toBeInTheDocument()
    expect(screen.getByText('Extension dialogs chunk failed to load')).toBeInTheDocument()
    expect(screen.queryByText('Composer panel error')).not.toBeInTheDocument()
    expect(screen.getByTestId('base-composer')).toBeInTheDocument()
    expect(installHostSpy).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('button', { name: /extensions/i })).toBeInTheDocument()
    expect(screen.queryByText('Extension dialogs panel error')).not.toBeInTheDocument()
    expect(installHostSpy).toHaveBeenCalledTimes(2)
  })
})
