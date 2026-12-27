import { SessionId } from '@shared/types/brand'
import { isObjectValue } from '@shared/utils/object-shape'
import * as Effect from 'effect/Effect'
import type { TSchema } from 'typebox'
import { platformPath } from '../../../platform/platform-services'
import type { SessionWorkspaceResourceRepositoryShape } from '../../../ports/session-workspace-resource-repository'
import { changeRequestService } from '../../../services/source-control/change-request-service-runtime'
import {
  agentChangeRequestWatches,
  linkAgentCreatedChangeRequest,
} from '../../../services/source-control/found-change-request-listener'
import { resolveLiveRemoteUrlRepository } from '../../../services/source-control/working-tree-source-control'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { onDemandToolRegistration } from '../openwaggle-on-demand-tools'
import { LIVE_SOURCE_CONTROL_TOOL_BACKEND } from '../source-control-tool-backend'
import { redactSourceControlText } from '../source-control-tool-redaction'
import { savedFullResult } from '../sessions-tool-result'
import type { SynchronousExtensionFactory } from '../synchronous-extension-factory'
import type {
  PullRequestToolBackend,
  PullRequestToolCall,
  PullRequestToolOutput,
} from './pull-request-tool-context'
import type * as PullRequestToolsApiModule from './pull-request-tools-api'
import { PULL_REQUEST_TOOLS_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { type PullRequestToolsPeers } from './pull-request-tools-module-file'
import { PULL_REQUEST_TOOLS_PEERS } from './pull-request-tools-module-peers-live'
import { PULL_REQUEST_TOOLS } from './pull-request-tools-parameters'

/*
 * The agent's pull request tools (issue #702, stories 55 to 59): nine deferred tools behind one
 * announcement line, served by the Session Host's change-request service. The main bundle holds
 * their registration; the rest loads on the first call from a file beside it
 * (pull-request-tools-module-file.ts).
 */

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

type PullRequestToolsApi = typeof PullRequestToolsApiModule

interface PullRequestToolsModule {
  readonly loadPullRequestTools: (peers: PullRequestToolsPeers) => Promise<PullRequestToolsApi>
}

function isPullRequestToolsModule(value: unknown): value is PullRequestToolsModule {
  return (
    isObjectValue(value) &&
    'loadPullRequestTools' in value &&
    typeof value.loadPullRequestTools === 'function'
  )
}

/** Loads the emitted module from beside the main bundle and hands it the peers. */
export async function loadPullRequestToolsModule(
  file: string = platformPath().join(__dirname, PULL_REQUEST_TOOLS_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  const loaded = requireMainLazyModuleFile(
    file,
    { name: 'pull request tools module', is: isPullRequestToolsModule },
    runtime,
  )
  return loaded.loadPullRequestTools(PULL_REQUEST_TOOLS_PEERS)
}

/**
 * The tools past their registration, and the `source_control` tool's two actions, loaded on the
 * first call. A built app keeps them in a file of their own; the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below. Anything else that runs this source,
 * such as a test, imports the module itself.
 */
export const loadPullRequestTools = lazyModule<PullRequestToolsApi>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./pull-request-tools-api')
    : loadPullRequestToolsModule(),
)

const PULL_REQUEST_RESULTS_DIRECTORY = 'pull-request-results'

/** The live source-control services the tools use. */
export const LIVE_PULL_REQUEST_TOOL_BACKEND: PullRequestToolBackend = {
  ...LIVE_SOURCE_CONTROL_TOOL_BACKEND,
  service: changeRequestService,
  resolveRemoteRepository: async (workingPath, remoteUrl) => {
    const resolved = await resolveLiveRemoteUrlRepository(
      workingPath,
      remoteUrl,
      LIVE_SOURCE_CONTROL_TOOL_BACKEND.access(),
    )
    return resolved === null ? null : { repository: resolved.repository, source: resolved.source }
  },
  linkCreated: linkAgentCreatedChangeRequest,
  watches: agentChangeRequestWatches,
  saveFullResult: (text, scratchDirectory, toolCallId) =>
    savedFullResult(text, scratchDirectory, toolCallId, PULL_REQUEST_RESULTS_DIRECTORY),
}

export interface PullRequestToolsInput extends Pick<
  PullRequestToolCall,
  'resolveAuthorizationMode' | 'scratchDirectory'
> {
  readonly sessionId: string
  readonly workspaces: Pick<SessionWorkspaceResourceRepositoryShape, 'getBound'>
  readonly backend?: PullRequestToolBackend
}

async function output(call: PullRequestToolCall) {
  try {
    return await (await loadPullRequestTools()).runPullRequestTool(call)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failed: PullRequestToolOutput = {
      text: redactSourceControlText(message),
      details: null,
      isError: true,
    }
    return failed
  }
}

export function createPullRequestToolsExtension(input: PullRequestToolsInput) {
  const workspace = async () => {
    const bound = await Effect.runPromise(input.workspaces.getBound(SessionId(input.sessionId)))
    return bound ? { workingPath: bound.workingPath, projectPath: bound.projectPath } : null
  }
  return ((pi) => {
    const registration = onDemandToolRegistration(pi)
    for (const tool of PULL_REQUEST_TOOLS) {
      // Each tool checks its own arguments against its schema when it runs.
      const schema: TSchema = tool.parameters
      registration.registerTool({
        name: tool.name,
        label: tool.label,
        description: tool.description,
        parameters: schema,
        executionMode: 'sequential',
        async execute(toolCallId, params, signal, _onUpdate, ctx) {
          const result = await output({
            name: tool.name,
            toolCallId,
            params,
            ctx,
            ...(signal ? { signal } : {}),
            sessionId: input.sessionId,
            workspace,
            backend: input.backend ?? LIVE_PULL_REQUEST_TOOL_BACKEND,
            ...(input.resolveAuthorizationMode
              ? { resolveAuthorizationMode: input.resolveAuthorizationMode }
              : {}),
            ...(input.scratchDirectory ? { scratchDirectory: input.scratchDirectory } : {}),
          })
          return {
            content: [{ type: 'text', text: result.text }],
            details: result.details,
            ...(result.isError ? { isError: true } : {}),
          }
        },
      })
    }
    // No rule of their own: source_control's one line announces both families (story 59).
  }) satisfies SynchronousExtensionFactory
}
