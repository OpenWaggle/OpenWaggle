import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import {
  createProjectActionsToolExtension,
  type ProjectActionToolServices,
} from './project-actions-tool-extension'
import { createIssueToolsExtension } from './issue-tools/issue-tools-extension'
import { createPullRequestToolsExtension } from './pull-request-tools/pull-request-tools-extension'
import { createSourceControlToolExtension } from './source-control-tool-extension'

/**
 * The Run's tools that act on a project: its saved actions and dev servers, how OpenWaggle
 * reaches its Git host, and its pull and merge requests. A Chat has no project, so it gets none of
 * the tools nor their rule lines (ADR 0076); a Chat moved to a project gets them from its next Run.
 */
export function projectToolExtensionFactories(input: {
  readonly sessionId: AgentKernelRunInput['session']['id']
  readonly runId: string
  /** Whether the Session is a Chat, which works in a Chat folder and has no project. */
  readonly chat: boolean
  readonly projectActions: ProjectActionToolServices
  /** The Session's access mode now, for a pull request write in a Run with no approver. */
  readonly resolveAuthorizationMode?: () => Promise<AgentAuthorizationMode>
  /** Where a pull request tool saves a result too large for the model. */
  readonly scratchDirectory?: string
}) {
  if (input.chat) return []
  return [
    createProjectActionsToolExtension({
      ...input.projectActions,
      sessionId: input.sessionId,
      runId: input.runId,
    }),
    // Keep these two together: source_control's one rule line announces both (story 59).
    createSourceControlToolExtension({
      sessionId: input.sessionId,
      workspaces: input.projectActions.workspaces,
    }),
    createPullRequestToolsExtension({ ...input, workspaces: input.projectActions.workspaces }),
    createIssueToolsExtension({ ...input, workspaces: input.projectActions.workspaces }),
  ]
}
