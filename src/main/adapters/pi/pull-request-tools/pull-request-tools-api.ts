import { match } from '@openwaggle/ts-match'
import type { Static, TSchema } from 'typebox'
import { Check, Errors } from 'typebox/value'
import { pullRequestChecks } from './pull-request-tool-checks'
import type {
  PullRequestToolAnswer,
  PullRequestToolCall,
  PullRequestToolEnv,
} from './pull-request-tool-context'
import { createPullRequest } from './pull-request-tool-create'
import { listPullRequests } from './pull-request-tool-list'
import { mergePullRequest } from './pull-request-tool-merge'
import { readPullRequest } from './pull-request-tool-read'
import { respondOnPullRequest, reviewPullRequest } from './pull-request-tool-respond'
import { failed, toolOutput } from './pull-request-tool-result'
import { updatePullRequest } from './pull-request-tool-update'
import { watchPullRequest } from './pull-request-tool-watch'
import { PULL_REQUEST_TOOL_PARAMETERS as SCHEMAS } from './pull-request-tools-parameters'

/*
 * What the main bundle calls of the pull request tools' module (pull-request-tools-module-file.ts):
 * one entry for every tool. It checks the arguments, finds the Session's Workspace and runs the
 * tool's handler over the change-request service.
 */

/**
 * Optional arguments some providers send as `null` mean "not given", at any depth: an object's
 * `null` properties are dropped, inside arrays too. An array keeps every element, so a `null` in a
 * list still fails the schema.
 */
function withoutNulls(params: unknown): unknown {
  if (Array.isArray(params)) return params.map(withoutNulls)
  if (typeof params !== 'object' || params === null) return params
  return Object.fromEntries(
    Object.entries(params).flatMap(([key, value]) =>
      value === null ? [] : [[key, withoutNulls(value)]],
    ),
  )
}

function invalidArguments(name: string, schema: TSchema, params: unknown) {
  const details = [...Errors(schema, params)]
    .map((error) => `${error.instancePath || 'arguments'}: ${error.message}`)
    .join('; ')
  return failed('invalid-target', `Invalid ${name} arguments: ${details}`)
}

/** Runs a handler with the arguments once they pass its tool's schema. */
function checked<S extends TSchema>(
  name: string,
  schema: S,
  params: unknown,
  handler: (params: Static<S>) => Promise<PullRequestToolAnswer>,
) {
  if (!Check(schema, params)) return Promise.resolve(invalidArguments(name, schema, params))
  return handler(params)
}

function handle(env: PullRequestToolEnv, params: unknown) {
  const { name } = env.call
  return match(name)
    .with('pull_request_read', () =>
      checked(name, SCHEMAS.pull_request_read, params, (args) => readPullRequest(env, args)),
    )
    .with('pull_request_list', () =>
      checked(name, SCHEMAS.pull_request_list, params, (args) => listPullRequests(env, args)),
    )
    .with('pull_request_checks', () =>
      checked(name, SCHEMAS.pull_request_checks, params, (args) => pullRequestChecks(env, args)),
    )
    .with('pull_request_create', () =>
      checked(name, SCHEMAS.pull_request_create, params, (args) => createPullRequest(env, args)),
    )
    .with('pull_request_update', () =>
      checked(name, SCHEMAS.pull_request_update, params, (args) => updatePullRequest(env, args)),
    )
    .with('pull_request_respond', () =>
      checked(name, SCHEMAS.pull_request_respond, params, (args) =>
        respondOnPullRequest(env, args),
      ),
    )
    .with('pull_request_review', () =>
      checked(name, SCHEMAS.pull_request_review, params, (args) => reviewPullRequest(env, args)),
    )
    .with('pull_request_merge', () =>
      checked(name, SCHEMAS.pull_request_merge, params, (args) => mergePullRequest(env, args)),
    )
    .with('pull_request_watch', () =>
      checked(name, SCHEMAS.pull_request_watch, params, (args) => watchPullRequest(env, args)),
    )
    .exhaustive()
}

async function answer(call: PullRequestToolCall) {
  const params = withoutNulls(call.params)
  const schema: TSchema = SCHEMAS[call.name]
  if (!Check(schema, params)) return invalidArguments(call.name, schema, params)
  const workspace = await call.workspace()
  if (!workspace) return failed('invalid-target', 'The Session no longer has an active Workspace.')
  const projectRoot =
    (await call.backend.resolveProjectRoot(workspace.workingPath)) ?? workspace.projectPath
  const env: PullRequestToolEnv = {
    call,
    workingPath: workspace.workingPath,
    projectRoot,
    service: (run) => call.backend.service().use(run),
  }
  return handle(env, params)
}

/** Runs one call of one pull request tool and shapes what the model reads. */
export async function runPullRequestTool(call: PullRequestToolCall) {
  call.signal?.throwIfAborted()
  return toolOutput(call, await answer(call))
}

/*
 * The `source_control` tool's two actions load with the pull request tools, the same family over
 * the same backend; the main bundle holds its registration and parameters
 * (source-control-tool-extension.ts).
 */
export { configureSessionSourceControl } from '../source-control-tool-configure'
export { readSourceControlStatus } from '../source-control-tool-status'

/*
 * The Host's rules for the pull request writes' approvals and this machine's file of them load
 * here too, the first time a write asks, an approval is kept, or Settings lists or revokes one.
 */
export { pullRequestGrants } from './pull-request-tool-grants'

/**
 * The Pull requests page's channels and a window's read of one request by its URL (ADR 0108): the
 * reads, the writes, the review drafts, Work on this and the Sessions linked to the page's rows.
 */
export {
  runChangeRequestPageChannel,
  runChangeRequestPageRead,
} from './pull-request-tools-page-channels'

/**
 * A TanStack Source checkout, by Git, and a Session's adoption fetch of a request's head load here
 * with Work on this's head fetch, which only these read (change-request-operations.ts
 * `checkoutChangeRequest`).
 */
export { checkoutChangeRequestWithGit } from '../../../services/git/change-request-git-checkout'
export { fetchChangeRequestRef } from '../../../services/git/change-request-ref-fetch'
/** The routing check of a push that presents a token (push-service.ts `pushResolvedRef`). */
export { pushRoutingRefusal } from '../../../services/git/git-token-fetch'
