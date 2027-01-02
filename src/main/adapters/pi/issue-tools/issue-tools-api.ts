import { match } from '@openwaggle/ts-match'
import type { PullRequestToolCall } from '../pull-request-tools/pull-request-tool-context'
import { failed, toolOutput } from '../pull-request-tools/pull-request-tool-result'
import {
  checkedToolArgs as checked,
  validateToolArgs,
  withoutNulls,
} from '../pull-request-tools/pull-request-tool-validation'
import type { IssueToolCall } from './issue-tool-authorize'
import {
  handleIssueComment,
  handleIssueCreate,
  handleIssueLink,
  handleIssueList,
  handleIssueRead,
  handleIssueUnlink,
  type IssueToolEnv,
} from './issue-tool-handlers'
import { handleIssueUpdate } from './issue-tool-update-handler'
import { watchIssue } from './issue-tool-watch'
import { ISSUE_TOOL_PARAMETERS as SCHEMAS } from './issue-tools-parameters'

function dispatch(env: IssueToolEnv, params: unknown) {
  const { name } = env.call
  return match(name)
    .with('issue_list', () =>
      checked(name, SCHEMAS.issue_list, params, (args) => handleIssueList(env, args)),
    )
    .with('issue_read', () =>
      checked(name, SCHEMAS.issue_read, params, (args) => handleIssueRead(env, args)),
    )
    .with('issue_create', () =>
      checked(name, SCHEMAS.issue_create, params, (args) => handleIssueCreate(env, args)),
    )
    .with('issue_comment', () =>
      checked(name, SCHEMAS.issue_comment, params, (args) => handleIssueComment(env, args)),
    )
    .with('issue_update', () =>
      checked(name, SCHEMAS.issue_update, params, (args) => handleIssueUpdate(env, args)),
    )
    .with('issue_link', () =>
      checked(name, SCHEMAS.issue_link, params, (args) => handleIssueLink(env, args)),
    )
    .with('issue_unlink', () =>
      checked(name, SCHEMAS.issue_unlink, params, (args) => handleIssueUnlink(env, args)),
    )
    .with('issue_watch', () =>
      checked(name, SCHEMAS.issue_watch, params, (args) => watchIssue(env, args)),
    )
    .exhaustive()
}

async function answer(call: IssueToolCall) {
  const params = withoutNulls(call.params)
  const invalid = validateToolArgs(call.name, SCHEMAS[call.name], params)
  if (invalid !== null) return invalid
  const workspace = await call.workspace()
  if (!workspace) return failed('invalid-target', 'The Session no longer has an active Workspace.')
  const projectRoot =
    (await call.backend.resolveProjectRoot(workspace.workingPath)) ?? workspace.projectPath
  const env: IssueToolEnv = {
    call,
    workingPath: workspace.workingPath,
    projectRoot,
    service: (run) => call.backend.issueService().use(run),
  }
  return dispatch(env, params)
}

export async function runIssueTool(call: IssueToolCall) {
  call.signal?.throwIfAborted()
  const { signal, resolveAuthorizationMode, scratchDirectory } = call
  const prCall: PullRequestToolCall = {
    name: 'pull_request_read',
    toolCallId: call.toolCallId,
    params: call.params,
    ctx: call.ctx,
    ...(signal !== undefined ? { signal } : {}),
    sessionId: call.sessionId,
    workspace: call.workspace,
    backend: call.backend,
    ...(resolveAuthorizationMode !== undefined ? { resolveAuthorizationMode } : {}),
    ...(scratchDirectory !== undefined ? { scratchDirectory } : {}),
  }
  return toolOutput(prCall, await answer(call))
}
