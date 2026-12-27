import { matchBy } from '@openwaggle/ts-match'
import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type { SessionWorkspaceResourceRepositoryShape } from '../../ports/session-workspace-resource-repository'
import { announceOnDemandTools, onDemandToolRegistration } from './openwaggle-on-demand-tools'
import { loadPullRequestTools } from './pull-request-tools/pull-request-tools-extension'
import {
  LIVE_SOURCE_CONTROL_TOOL_BACKEND,
  type SourceControlToolBackend,
} from './source-control-tool-backend'
import {
  assertSourceControlArguments,
  sourceControlToolParameters,
} from './source-control-tool-parameters'
import { redactSourceControlText } from './source-control-tool-redaction'
import type { SynchronousExtensionFactory } from './synchronous-extension-factory'

export type { SourceControlToolBackend } from './source-control-tool-backend'

export interface SourceControlToolInput {
  readonly sessionId: string
  readonly workspaces: Pick<SessionWorkspaceResourceRepositoryShape, 'getBound'>
  readonly backend?: SourceControlToolBackend
}

const DESCRIPTION =
  'Read and configure how OpenWaggle reaches the source control host (GitHub, GitLab or TanStack Source, including self-hosted) behind this Session\'s git remote. "status" is read-only: remote, host provider and how it was decided, repository, CLI and signed-in accounts, the current branch\'s change request, the change request open destination, and any attention with a nextStep. Use it to diagnose "View PR/MR doesn\'t work". "configure" applies one persistent change the user asked for and asks them to authorize it: "set-host-provider" or "declare-project-host" for a host like "git.acme.io", "set-open-destination" ("inspector" or "website" at a scope), or "set-repository-account". It never signs in or reads tokens; when status says not-signed-in, tell the user how to sign in.'

async function execute(
  input: SourceControlToolInput,
  params: unknown,
  ctx: ExtensionContext,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  assertSourceControlArguments(params)
  const backend = input.backend ?? LIVE_SOURCE_CONTROL_TOOL_BACKEND
  const bound = await Effect.runPromise(input.workspaces.getBound(SessionId(input.sessionId)))
  if (!bound) throw new Error('The Session no longer has an active Workspace.')
  const projectRoot = (await backend.resolveProjectRoot(bound.workingPath)) ?? bound.projectPath
  const scope = { workingPath: bound.workingPath, projectRoot }
  // Both actions load with the pull request tools' module; the main bundle holds the registration.
  const tools = await loadPullRequestTools()
  return matchBy(params, 'action')
    .with('status', () => tools.readSourceControlStatus(scope, backend))
    .with('configure', (change) =>
      tools.configureSessionSourceControl(change, scope, backend, ctx, signal),
    )
    .exhaustive()
}

/**
 * The one `<rules>` line for the whole source-control family, `source_control` and the
 * `pull_request_*` tools (issue #702, story 59), so the pull request tools add nothing to the
 * first-turn prefix. It is 9 o200k tokens shorter than source_control's own line was, because the
 * Queen's budget had about 7 to spare. The pull request extension announces nothing.
 * `projectToolExtensionFactories` (pi-agent-kernel-run.ts) registers both extensions together for
 * a project Session and neither for a Chat, so the line never names tools the Run lacks.
 */
const SOURCE_CONTROL_RULE =
  'Pull requests (pull_request_*), host setup and View PR/MR failures (source_control) load with tool_search or codemode.'

export function createSourceControlToolExtension(input: SourceControlToolInput) {
  return ((pi) => {
    onDemandToolRegistration(pi).registerTool({
      name: 'source_control',
      label: 'Source Control',
      description: DESCRIPTION,
      parameters: sourceControlToolParameters,
      executionMode: 'sequential',
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        try {
          const result = await execute(input, params, ctx, signal)
          return { content: [{ type: 'text', text: JSON.stringify(result) }], details: result }
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: redactSourceControlText(
                  error instanceof Error ? error.message : String(error),
                ),
              },
            ],
            details: null,
            isError: true,
          }
        }
      },
    })
    announceOnDemandTools(pi, { rule: SOURCE_CONTROL_RULE })
  }) satisfies SynchronousExtensionFactory
}
