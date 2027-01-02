import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'
import type { GlabRun, GlabRunResult } from '../gitlab-api-client'

/*
 * A fake `glab` that answers recorded `glab api --include` output, and keeps every call. The
 * replies are cut down by hand from real gitlab.com answers, with invented names.
 */

export const HOST = 'gitlab.example.com'

export const REPOSITORY: SourceControlRepositoryIdentity = {
  provider: 'gitlab',
  host: HOST,
  owner: 'acme/platform',
  repository: 'app',
}

/** The project's REST id segment: its whole path encoded as one segment. */
export const PROJECT = 'projects/acme%2Fplatform%2Fapp'

export const TARGET: ChangeRequestTarget = { repository: REPOSITORY, number: 7 }

export const HEAD = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0'
export const BASE = 'b1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0'

export interface GlabCall {
  readonly args: readonly string[]
  readonly input: string | undefined
  /** The output bound the call asked glab's runner for. */
  readonly maxBuffer: number | undefined
}

export type GlabReply = GlabRunResult | ((call: GlabCall) => GlabRunResult)

const REASONS: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
}

/** `glab api --include` output for one answer; glab exits 1 for a status of 400 or more. */
export function http(
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const headerLines = Object.entries({ 'Content-Type': 'application/json', ...headers })
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n')
  const failed = status >= 400
  const message =
    typeof body === 'object' && body !== null && 'message' in body ? String(body.message) : ''
  const result: GlabRunResult = {
    stdout: `HTTP/2.0 ${status} ${REASONS[status] ?? ''}\n${headerLines}\n\n${text}`,
    stderr: failed ? `glab: ${message} (HTTP ${status})\n` : '',
    code: failed ? 1 : 0,
    missing: false,
  }
  return result
}

/** A JSON answer with status 200. */
export function ok(body: unknown, headers: Readonly<Record<string, string>> = {}) {
  return http(200, body, headers)
}

/** A GraphQL answer carrying `data`. */
export function data(value: unknown) {
  return ok({ data: value })
}

/**
 * A GraphQL schema error naming fields the host does not have, as gitlab.com answers one: HTTP 200
 * with `errors` carrying `extensions.code: "undefinedField"`, and glab exiting 1 with the first
 * message on stderr (glab 1.135.0, read 27 Dec 2026 against gitlab.com with a field it lacks).
 */
export function missingFields(fields: readonly (readonly [type: string, field: string])[]) {
  const errors = fields.map(([type, field], index) => ({
    message: `Field '${field}' doesn't exist on type '${type}'`,
    locations: [{ line: 1, column: 60 + index * 20 }],
    path: ['query MergeRequest', 'project', 'mergeRequest', field],
    extensions: { code: 'undefinedField', typeName: type, fieldName: field },
  }))
  const answer = ok({ errors })
  const result: GlabRunResult = {
    ...answer,
    stderr: `glab: ${errors[0]?.message ?? ''}\n`,
    code: 1,
  }
  return result
}

/** glab ended without an HTTP answer. */
export function ranWithout(stderr: string) {
  const result: GlabRunResult = { stdout: '', stderr, code: 1, missing: false }
  return result
}

export const GLAB_MISSING: GlabRunResult = { stdout: '', stderr: '', code: 1, missing: true }

/** A runner answering `replies` in order; a call past the last reply fails the test. */
export function fakeGlab(replies: readonly GlabReply[]) {
  const calls: GlabCall[] = []
  const glab: GlabRun = async (args, options) => {
    const call: GlabCall = { args, input: options?.input, maxBuffer: options?.maxBuffer }
    calls.push(call)
    const reply = replies[calls.length - 1]
    if (reply === undefined) throw new Error(`No recorded reply for glab ${args.join(' ')}`)
    return typeof reply === 'function' ? reply(call) : reply
  }
  return { glab, calls }
}

/** The REST path (with query) a recorded call asked for. */
export function pathOf(call: GlabCall | undefined) {
  const args = call?.args ?? []
  const method = args.indexOf('--method')
  return args[method + 2] ?? ''
}

export function methodOf(call: GlabCall | undefined) {
  const args = call?.args ?? []
  return args[args.indexOf('--method') + 1] ?? ''
}

/** The JSON a recorded call sent on standard input. */
export function bodyOf(call: GlabCall | undefined) {
  const body: unknown = JSON.parse(call?.input ?? 'null')
  return body
}

/** The variables a recorded GraphQL call sent. */
export function variablesOf(call: GlabCall | undefined) {
  const body = bodyOf(call)
  const variables: unknown =
    typeof body === 'object' && body !== null && 'variables' in body ? body.variables : null
  return variables
}

/** The GraphQL document a recorded call sent. */
export function queryOf(call: GlabCall | undefined) {
  const body = bodyOf(call)
  return typeof body === 'object' && body !== null && 'query' in body ? String(body.query) : ''
}

/** A merge request as the summary selection answers it. */
export function summaryNode(overrides: object = {}) {
  return {
    iid: '7',
    title: 'Add the thing',
    webUrl: `https://${HOST}/acme/platform/app/-/merge_requests/7`,
    state: 'opened',
    draft: false,
    sourceBranch: 'feature/thing',
    targetBranch: 'main',
    diffHeadSha: HEAD,
    updatedAt: '2027-01-01T10:00:00Z',
    detailedMergeStatus: 'MERGEABLE',
    conflicts: false,
    approved: true,
    userNotesCount: 3,
    author: {
      username: 'mona',
      name: 'Mona Lisa',
      avatarUrl: '/uploads/-/system/user/avatar/1/a.png',
      bot: false,
    },
    approvedBy: { nodes: [{ username: 'hubot' }] },
    reviewers: {
      nodes: [
        {
          username: 'hubot',
          name: 'Hu Bot',
          avatarUrl: null,
          bot: false,
          mergeRequestInteraction: { reviewState: 'APPROVED' },
        },
      ],
    },
    headPipeline: { status: 'SUCCESS' },
    labels: { nodes: [{ title: 'bug', color: '#d73a4a', description: null }] },
    ...overrides,
  }
}

/** A merge request as the detail selection answers it. */
export function detailNode(overrides: object = {}) {
  return {
    ...summaryNode(),
    id: 'gid://gitlab/MergeRequest/700',
    description: 'Does the thing.',
    sourceProjectId: 11,
    sourceProject: { fullPath: 'acme/platform/app' },
    targetProjectId: 11,
    squashOnMerge: false,
    squashReadOnly: false,
    autoMergeEnabled: false,
    divergedFromTargetBranch: false,
    userNotesCount: 4,
    resolvableDiscussionsCount: 3,
    resolvedDiscussionsCount: 1,
    diffRefs: { baseSha: BASE },
    diffStatsSummary: { additions: 10, deletions: 2, fileCount: 1 },
    diffStats: [{ path: 'src/thing.ts', additions: 10, deletions: 2 }],
    userPermissions: { canMerge: true },
    headPipeline: {
      status: 'FAILED',
      jobs: {
        nodes: [{ name: 'test', status: 'FAILED', webPath: '/acme/platform/app/-/jobs/91' }],
      },
    },
    ...overrides,
  }
}

/** `project { mergeRequest }` carrying `node`. */
export function mergeRequestData(node: unknown) {
  return data({ project: { mergeRequest: node } })
}
