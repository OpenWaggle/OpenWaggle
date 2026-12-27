import type { GlabRunResult } from '../gitlab-api-client'
import type { ChangeRequestTarget } from '@shared/types/change-request-driver'

/*
 * Replies recorded from a private project on a self-managed GitLab 19.6 (Free) through glab
 * 1.135.0 on 27 Dec 2026, rewritten to the made-up host and project below with every id, person,
 * address, sha and date replaced. Each keeps the shape GitLab and glab gave: the status line ends
 * in a bare newline and the headers in CRLF, and glab prints a list `message` as Go's
 * `map[message:[…]]`.
 */

export const LIVE_HOST = 'gitlab.example.test'

export const LIVE_TARGET: ChangeRequestTarget = {
  repository: { provider: 'gitlab', host: LIVE_HOST, owner: 'acme/tools', repository: 'widgets' },
  number: 6,
}

export const LIVE_PROJECT = 'projects/acme%2Ftools%2Fwidgets'

const REASONS: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  403: 'Forbidden',
  405: 'Method Not Allowed',
  409: 'Conflict',
}

/** One `glab api --include` answer as glab 1.135.0 prints it. */
export function liveAnswer(status: number, body: unknown, stderr = '') {
  const text = JSON.stringify(body)
  const headers = [
    'Cache-Control: no-cache',
    `Content-Length: ${text.length}`,
    'Content-Type: application/json',
    'Date: Mon, 04 Jan 2027 09:00:00 GMT',
    'X-Request-Id: 01JREQUESTIDREQUESTID00000',
  ].join('\r\n')
  const result: GlabRunResult = {
    stdout: `HTTP/2.0 ${status} ${REASONS[status] ?? ''}\n${headers}\r\n\r\n${text}`,
    stderr,
    code: status >= 400 ? 1 : 0,
    missing: false,
  }
  return result
}

const AUTHOR = {
  username: 'mona',
  name: 'Mona Lisa',
  avatarUrl: '/uploads/-/system/user/avatar/7/avatar.png?v=1',
  bot: false,
}

/** `MergeRequest` as the summary selection read it, on a project with no approval rule. */
export function liveSummaryNode(overrides: object = {}) {
  return {
    iid: '6',
    title: 'Squash while the squash flag is off',
    webUrl: `https://${LIVE_HOST}/acme/tools/widgets/-/merge_requests/6`,
    state: 'opened',
    draft: false,
    sourceBranch: 'merge/squash',
    targetBranch: 'main',
    diffHeadSha: '1a2b3c4d5e6f1a2b3c4d5e6f1a2b3c4d5e6f1a2b',
    updatedAt: '2027-01-04T08:00:00Z',
    detailedMergeStatus: 'MERGEABLE',
    conflicts: false,
    approved: false,
    author: AUTHOR,
    approvedBy: { nodes: [] },
    reviewers: { nodes: [] },
    headPipeline: null,
    labels: { nodes: [] },
    ...overrides,
  }
}

export function liveMergeRequest(node: unknown) {
  return liveAnswer(200, { data: { project: { mergeRequest: node } } })
}
