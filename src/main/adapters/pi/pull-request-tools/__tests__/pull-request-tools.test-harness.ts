import { isMatching, P } from '@diegogbrisa/ts-match'
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type {
  ChangeRequestResult,
  SourceControlRepositoryIdentity,
} from '@shared/types/change-request'
import type { ChangeRequestCapabilities } from '@shared/types/change-request-driver'
import type { SourceControlProviderSource } from '@shared/types/source-control'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, vi } from 'vitest'
import type { ChangeRequestDriver } from '../../../../ports/change-request-driver'
import type { SourceControlProvider } from '../../../../ports/source-control-provider'
import { fakeDriver } from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  changeRequestService,
  configureChangeRequestDrivers,
} from '../../../../services/source-control/change-request-service-runtime'
import type { AgentChangeRequestWatches } from '../../../../services/source-control/found-change-request-listener'
import type { SourceControlRemoteResolution } from '../../../../services/source-control/source-control-remote-resolution'
import type { SourceControlSettingsAccess } from '../../../../services/source-control/source-control-settings-access'
import { OPENWAGGLE_AUTHORIZE_KEY } from '../../agent-kernel/openwaggle-authorize-channel'
import type { PullRequestToolBackend } from '../pull-request-tool-context'
import { createPullRequestToolsExtension } from '../pull-request-tools-extension'

export const WORKING_PATH = '/worktrees/session-1'
export const PROJECT_ROOT = '/projects/app'

export const GITHUB_REPOSITORY = {
  provider: 'github',
  host: 'github.com',
  owner: 'acme',
  repository: 'app',
} as const satisfies SourceControlRepositoryIdentity

afterEach(() => {
  configureChangeRequestDrivers(null)
})

export interface HarnessOptions {
  readonly driver?: Partial<ChangeRequestDriver>
  readonly capabilities?: Partial<ChangeRequestCapabilities>
  /** What the user answers when asked; never asked when the channel lets a YOLO Session pass. */
  readonly approved?: boolean
  readonly hasUI?: boolean
  readonly mode?: AgentAuthorizationMode
  readonly branch?: string | null
  /** What the lookup of the Session branch's request answers. */
  readonly current?: ChangeRequestResult
  /** The Session Host's watches; none where the process runs no watches. */
  readonly watches?: AgentChangeRequestWatches | null
  /** What deciding the provider of another URL's repository answers. */
  readonly resolveRemote?: (remoteUrl: string) => SourceControlRepositoryIdentity | null
  /** How that provider was decided; the person's choice unless a test says otherwise. */
  readonly remoteSource?: SourceControlProviderSource
  /** The repository of the Session's remote; acme/app on github.com unless a test says otherwise. */
  readonly sessionRepository?: SourceControlRepositoryIdentity
}

function resolved(repository: SourceControlRepositoryIdentity) {
  const { provider, host, owner } = repository
  const resolution: SourceControlRemoteResolution = {
    kind: 'resolved',
    remote: { name: 'origin', url: `git@${host}:${owner}/${repository.repository}.git` },
    repository,
    hostState: { host, provider, source: 'public-host' },
    attention: null,
  }
  return {
    resolution,
    sourceControl: {
      remote: resolution.remote,
      repository: resolution.repository,
      hostState: resolution.hostState,
      info: { id: provider, host },
      provider: fromPartial<SourceControlProvider>({}),
      webUrl: `https://${host}/${owner}/${repository.repository}`,
    },
  }
}

/** The pull request tools over the real change-request service with a fake driver. */
export function pullRequestToolsHarness(options: HarnessOptions = {}) {
  const driver = fakeDriver(options.driver, {
    listStates: ['open', 'closed', 'merged', 'all'],
    ...options.capabilities,
  })
  configureChangeRequestDrivers([driver], { ttlMs: 0 })
  const access: SourceControlSettingsAccess = {
    read: async () => DEFAULT_SETTINGS,
    patch: vi.fn(async () => undefined),
  }
  const backend = {
    access: () => access,
    openWorkingTree: vi.fn<PullRequestToolBackend['openWorkingTree']>(async () =>
      resolved(options.sessionRepository ?? GITHUB_REPOSITORY),
    ),
    resolveProjectRoot: vi.fn(async () => PROJECT_ROOT),
    currentBranch: vi.fn(async () => (options.branch === undefined ? 'fix' : options.branch)),
    findCurrentChangeRequest: vi.fn<PullRequestToolBackend['findCurrentChangeRequest']>(
      async () => ({
        result: options.current ?? {
          ok: false,
          code: 'no-change-request',
          message: 'No pull request found for fix.',
        },
        account: null,
        repository: GITHUB_REPOSITORY,
        forkLookupFailed: false,
      }),
    ),
    service: changeRequestService,
    resolveRemoteRepository: vi.fn(async (_workingPath: string, remoteUrl: string) => {
      const repository = options.resolveRemote?.(remoteUrl) ?? null
      return repository === null
        ? null
        : { repository, source: options.remoteSource ?? 'user-choice' }
    }),
    linkCreated: vi.fn<PullRequestToolBackend['linkCreated']>(async () => 'linked'),
    watches: () => options.watches ?? null,
    saveFullResult: vi.fn(async () => '/scratch/pull-request-results/call.json'),
  } satisfies PullRequestToolBackend
  const authorize = vi.fn(async () => options.approved ?? true)
  const ctx = fromPartial<ExtensionToolContext>({
    hasUI: options.hasUI ?? true,
    ui: Object.assign({ confirm: async () => false }, { [OPENWAGGLE_AUTHORIZE_KEY]: authorize }),
  })
  const tools = new Map<string, ToolDefinition>()
  const rules: string[] = []
  createPullRequestToolsExtension({
    sessionId: 'session-1',
    workspaces: {
      getBound: () =>
        Effect.succeed({
          id: 'workspace-1',
          projectPath: PROJECT_ROOT,
          workingPath: WORKING_PATH,
          kind: 'managed-worktree',
          pending: false,
          worktreeBranch: 'fix',
        }),
    },
    backend,
    resolveAuthorizationMode: async () => options.mode ?? 'ask-for-approval',
    scratchDirectory: '/scratch',
  })(
    fromPartial<ExtensionAPI>({
      registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
      on: (event: string, handler: (event: unknown) => unknown) => {
        if (event !== 'before_agent_start') return
        const options = { promptGuidelines: rules, sections: {} }
        handler({ systemPromptOptions: options })
      },
      getAllTools: () => [],
      getActiveTools: () => [],
    }),
  )
  const run = async (name: string, params: unknown) => {
    const tool = tools.get(name)
    if (!tool) throw new Error(`${name} was not registered`)
    const result = await tool.execute('call-1', params, undefined, undefined, ctx)
    const [content] = result.content
    const text = content?.type === 'text' ? content.text : ''
    return {
      text,
      details: result.details,
      isError: 'isError' in result && result.isError,
    }
  }
  return { run, tools, rules, driver, backend, authorize }
}

/** The JSON a successful call answered. */
export function parsed(result: { readonly text: string }) {
  const value: unknown = JSON.parse(result.text)
  return value
}

interface AuthorizeMock {
  readonly mock: { readonly calls: readonly unknown[][] }
}

/** What each request to the user said. */
export function messagesOf(authorize: AuthorizeMock) {
  return authorize.mock.calls.map(([request]) =>
    isMatching({ message: P.string }, request) ? request.message : null,
  )
}

/** The grant each request to the user named. */
export function scopeOf(authorize: AuthorizeMock) {
  return authorize.mock.calls.map(([request]) =>
    isMatching({ scopeKey: { requesterId: P.string, resource: P.string } }, request)
      ? request.scopeKey
      : null,
  )
}
