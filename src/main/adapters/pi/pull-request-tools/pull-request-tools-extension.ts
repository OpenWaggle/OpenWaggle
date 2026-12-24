import { match, matchBy } from '@openwaggle/ts-match'
import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import {
  changeRequestListQuerySchema,
  changeRequestSectionRequestSchema,
} from '@shared/schemas/change-request-page'
import { changeRequestWriteSchema } from '@shared/schemas/change-request-write'
import { sourceControlConfigureRequestSchema } from '@shared/schemas/source-control'
import { jsonObjectSchema, storedAuthorizationGrantSchema } from '@shared/schemas/validation'
import {
  authorizationScopeKeysMatch,
  findMatchingGrant,
  isAgentAuthorizationCapability,
  PULL_REQUEST_REQUESTER_ID,
} from '@shared/types/agent-authorization-grants'
import { SessionId } from '@shared/types/brand'
import * as sourceControlTypes from '@shared/types/source-control'
import * as changeRequestUrl from '@shared/utils/change-request-url'
import { isObjectValue } from '@shared/utils/object-shape'
import * as sourceControlPresentation from '@shared/utils/source-control-presentation'
import * as utf8ByteLength from '@shared/utils/utf8-byte-length'
import * as Effect from 'effect/Effect'
import type { TSchema } from 'typebox'
import { Check, Errors } from 'typebox/value'
import { createLogger } from '../../../logger'
import { platformPath, runPlatformEffect } from '../../../platform/platform-services'
import type { SessionWorkspaceResourceRepositoryShape } from '../../../ports/session-workspace-resource-repository'
import { changeRequestService } from '../../../services/source-control/change-request-service-runtime'
import {
  agentChangeRequestWatches,
  linkAgentCreatedChangeRequest,
} from '../../../services/source-control/found-change-request-listener'
import { settingsGitHubHostTest } from '../../../services/source-control/source-control-settings-access'
import { resolveLiveRemoteUrlRepository } from '../../../services/source-control/working-tree-source-control'
import { lazyModule } from '../../../utils/lazy-module'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import * as mergeCheck from '../../../services/source-control/change-request-merge-check'
import * as hashing from '../../platform/hashing'
import { fileTextIfPresent, writeFileAtomically } from '../../platform-file-access'
import * as authorizeChannel from '../agent-kernel/openwaggle-authorize-channel'
import { onDemandToolRegistration } from '../openwaggle-on-demand-tools'
import { LIVE_SOURCE_CONTROL_TOOL_BACKEND } from '../source-control-tool-backend'
import * as redaction from '../source-control-tool-redaction'
import { savedFullResult } from '../sessions-tool-result'
import type { SynchronousExtensionFactory } from '../synchronous-extension-factory'
import type {
  PullRequestToolBackend,
  PullRequestToolCall,
  PullRequestToolOutput,
} from './pull-request-tool-context'
import type * as PullRequestToolsApiModule from './pull-request-tools-api'
import {
  PULL_REQUEST_TOOLS_MODULE_FILE_NAME,
  type PullRequestToolsPeers,
} from './pull-request-tools-module-file'
import * as parameters from './pull-request-tools-parameters'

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

/** The main bundle's modules the emitted file imports, handed over when it loads. */
const PULL_REQUEST_TOOLS_PEERS: PullRequestToolsPeers = {
  'src/main/adapters/pi/agent-kernel/openwaggle-authorize-channel.ts': authorizeChannel,
  'src/main/adapters/pi/pull-request-tools/pull-request-tools-parameters.ts': parameters,
  'src/main/adapters/pi/source-control-tool-redaction.ts': redaction,
  'src/main/adapters/platform-file-access.ts': { fileTextIfPresent, writeFileAtomically },
  'src/main/adapters/platform/hashing.ts': hashing,
  'src/main/logger.ts': { createLogger },
  'src/main/platform/platform-services.ts': { platformPath, runPlatformEffect },
  'src/main/services/source-control/source-control-settings-access.ts': { settingsGitHubHostTest },
  'src/shared/schema.ts': { parseJsonUnknown, safeDecodeUnknown },
  'src/shared/schemas/change-request-page.ts': {
    changeRequestListQuerySchema,
    changeRequestSectionRequestSchema,
  },
  'src/shared/schemas/change-request-write.ts': { changeRequestWriteSchema },
  'src/main/services/source-control/change-request-merge-check.ts': mergeCheck,
  'src/shared/schemas/source-control.ts': { sourceControlConfigureRequestSchema },
  'src/shared/schemas/validation.ts': { jsonObjectSchema, storedAuthorizationGrantSchema },
  'src/shared/types/agent-authorization-grants.ts': {
    authorizationScopeKeysMatch,
    findMatchingGrant,
    isAgentAuthorizationCapability,
    PULL_REQUEST_REQUESTER_ID,
  },
  'src/shared/types/source-control.ts': sourceControlTypes,
  'src/shared/utils/change-request-url.ts': changeRequestUrl,
  'src/shared/utils/source-control-presentation.ts': sourceControlPresentation,
  'src/shared/utils/utf8-byte-length.ts': utf8ByteLength,
  '@openwaggle/ts-match': { match, matchBy },
  'typebox/value': { Check, Errors },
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
      text: redaction.redactSourceControlText(message),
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
    for (const tool of parameters.PULL_REQUEST_TOOLS) {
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
