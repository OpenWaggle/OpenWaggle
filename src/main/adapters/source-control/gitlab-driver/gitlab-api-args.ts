import type { GitlabRestCall } from './gitlab-api-client'

/** The argument lists of `glab api`: a REST call, or GraphQL with the document on stdin. */

const CONTENT_TYPE_JSON = 'Content-Type: application/json'

function queryString(query: GitlabRestCall['query']) {
  const parts: string[] = []
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue
    if (typeof value === 'object') {
      for (const item of value) {
        parts.push(`${encodeURIComponent(`${key}[]`)}=${encodeURIComponent(item)}`)
      }
      continue
    }
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  return parts.length === 0 ? '' : `?${parts.join('&')}`
}

/** The argument list of one REST call. */
export function restArgs(host: string, call: GitlabRestCall) {
  const args = [
    'api',
    '--hostname',
    host,
    '--include',
    '--method',
    call.method ?? 'GET',
    `${call.path}${queryString(call.query)}`,
  ]
  if (call.body !== undefined) args.push('--input', '-', '--header', CONTENT_TYPE_JSON)
  return args
}

/** The argument list of one GraphQL call; the document and variables go on standard input. */
export function graphqlArgs(host: string) {
  return [
    'api',
    '--hostname',
    host,
    '--include',
    '--method',
    'POST',
    'graphql',
    '--input',
    '-',
    '--header',
    CONTENT_TYPE_JSON,
  ]
}
