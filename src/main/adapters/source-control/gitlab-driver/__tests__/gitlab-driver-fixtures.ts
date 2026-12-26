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
    const call: GlabCall = { args, input: options?.input }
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
