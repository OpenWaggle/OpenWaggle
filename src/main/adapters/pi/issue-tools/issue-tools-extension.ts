import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import type { TSchema } from 'typebox'
import { runHostEffect } from '../../../application/host-effect-runner'
import { unlinkIssue } from '../../../application/linked-issues'
import type { SessionWorkspaceResourceRepositoryShape } from '../../../ports/session-workspace-resource-repository'
import {
  agentIssueWatches,
  linkAgentCreatedIssue,
} from '../../../services/source-control/found-issue-listener'
import { issueTrackerService } from '../../../services/source-control/issue-tracker-service-runtime'
import { onDemandToolRegistration } from '../openwaggle-on-demand-tools'
import type { PullRequestToolOutput } from '../pull-request-tools/pull-request-tool-context'
import {
  LIVE_PULL_REQUEST_TOOL_BACKEND,
  loadPullRequestTools,
} from '../pull-request-tools/pull-request-tools-extension'
import { redactedHostText } from '../source-control-tool-redaction'
import type { SynchronousExtensionFactory } from '../synchronous-extension-factory'
import type { IssueToolBackend, IssueToolCall } from './issue-tool-authorize'
import { ISSUE_TOOLS } from './issue-tools-parameters'

export const LIVE_ISSUE_TOOL_BACKEND: IssueToolBackend = {
  ...LIVE_PULL_REQUEST_TOOL_BACKEND,
  issueService: issueTrackerService,
  issueWatches: agentIssueWatches,
  linkIssue: linkAgentCreatedIssue,
  unlinkIssue: async (sessionId, target) => {
    const exit = await runHostEffect(unlinkIssue(SessionId(sessionId), target)).catch(() => null)
    return exit !== null && Exit.isSuccess(exit) ? exit.value : null
  },
}

export interface IssueToolsInput extends Pick<
  IssueToolCall,
  'resolveAuthorizationMode' | 'scratchDirectory'
> {
  readonly sessionId: string
  readonly workspaces: Pick<SessionWorkspaceResourceRepositoryShape, 'getBound'>
  readonly backend?: IssueToolBackend
}

async function runOutput(call: IssueToolCall) {
  try {
    return await (await loadPullRequestTools()).runIssueTool(call)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const result: PullRequestToolOutput = {
      text: redactedHostText(message),
      details: null,
      isError: true,
    }
    return result
  }
}

export function createIssueToolsExtension(input: IssueToolsInput) {
  const workspace = async () => {
    const bound = await Effect.runPromise(input.workspaces.getBound(SessionId(input.sessionId)))
    return bound ? { workingPath: bound.workingPath, projectPath: bound.projectPath } : null
  }
  return ((pi) => {
    const registration = onDemandToolRegistration(pi)
    for (const tool of ISSUE_TOOLS) {
      const schema: TSchema = tool.parameters
      registration.registerTool({
        name: tool.name,
        label: tool.label,
        description: tool.description,
        parameters: schema,
        executionMode: 'sequential',
        async execute(toolCallId, params, signal, _onUpdate, ctx) {
          const result = await runOutput({
            name: tool.name,
            toolCallId,
            params,
            ctx,
            ...(signal ? { signal } : {}),
            sessionId: input.sessionId,
            workspace,
            backend: input.backend ?? LIVE_ISSUE_TOOL_BACKEND,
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
  }) satisfies SynchronousExtensionFactory
}
