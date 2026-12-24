import type { ChangeRequestActivity } from '@shared/types/change-request-conversation'
import {
  type ChangeRequestOutcome,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestCheckLog,
  ChangeRequestChecks,
  ChangeRequestCommits,
  ChangeRequestDetail,
  ChangeRequestFilePatch,
} from '@shared/types/change-request-hosted'
import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'

/*
 * One pull request as the Host reads it, section by section, for the detail's component tests.
 * Imports nothing that reaches the IPC module, so a `vi.mock` factory can load it.
 */

export const REQUEST_URL = 'https://github.com/acme/tools/pull/655'
const HEAD = 'a41c9e2b7f00000000000000000000000000beef'

const DETAIL: ChangeRequestDetail = {
  title: 'Host: bound glab api calls to one minute',
  url: REQUEST_URL,
  baseRef: 'main',
  headRef: 'mk/glab-timeout',
  state: 'open',
  reference: '655',
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'tools' },
  number: 655,
  headCommit: HEAD,
  author: 'mkoval',
  changedFiles: 4,
  additions: 64,
  deletions: 7,
  files: [],
  checks: [],
  reviewDecision: 'review-required',
  mergeability: 'mergeable',
  checksState: 'failing',
  updatedAt: '2026-12-24T03:00:00Z',
  labels: [{ name: 'source-control', color: '0e8a16' }],
  commentsCount: 1,
  reviewsCount: 1,
  reviewThreadsCount: 1,
  unresolvedReviewThreadsCount: 1,
  merge: { allowed: false, reason: null, methods: ['squash'] },
  body: 'Every `glab api` call now runs under the one-minute limit.',
  requestedReviewers: [{ login: 'diego' }],
}

export const PAGE_DETAIL: ChangeRequestPageDetail = {
  detail: DETAIL,
  permissions: null,
  capabilities: { ...NO_CHANGE_REQUEST_CAPABILITIES, checks: true, checkLogs: true, commits: true },
  projectPath: null,
}

export const CHECKS: ChangeRequestChecks = {
  headCommit: HEAD,
  state: 'failing',
  checks: [
    { id: 'c-1', name: 'Unit Tests', status: 'passed', url: null, required: true },
    {
      id: 'c-2',
      name: 'Typecheck & Lint',
      status: 'failed',
      url: 'https://github.com/acme/tools/actions/runs/1/job/2',
      required: true,
    },
  ],
}

export const ACTIVITY: ChangeRequestActivity = {
  conversation: [
    {
      id: 'r-1',
      kind: 'review',
      author: { login: 'arivera' },
      body: 'Looks right.',
      createdAt: '2026-12-24T02:00:00Z',
      editedAt: null,
      url: null,
      reviewVerdict: 'approve',
    },
  ],
  reviewThreads: [
    {
      id: 't-1',
      path: 'src/cli-runner.ts',
      line: 41,
      side: 'right',
      resolved: false,
      outdated: false,
      comments: [
        {
          id: 'tc-1',
          kind: 'review-comment',
          author: { login: 'arivera' },
          body: 'Does the drain grace still apply here?',
          createdAt: '2026-12-24T02:10:00Z',
          editedAt: null,
          url: null,
        },
      ],
    },
  ],
  timeline: [
    {
      id: 'e-1',
      kind: 'committed',
      actor: { login: 'mkoval' },
      createdAt: '2026-12-24T01:00:00Z',
      text: 'Pushed 1 commit',
    },
  ],
  truncated: false,
}

export const COMMITS: ChangeRequestCommits = {
  commits: [
    {
      oid: 'a41c9e2000000000000000000000000000000001',
      headline: 'fix(source-control): bound glab api calls',
      authorName: 'M Koval',
      author: { login: 'mkoval' },
      authoredAt: '2026-12-23T22:00:00Z',
      checksState: 'passing',
    },
    {
      oid: '7be0f13000000000000000000000000000000002',
      headline: 'test(source-control): server that never answers',
      authorName: 'M Koval',
      author: null,
      authoredAt: '2026-12-23T23:00:00Z',
      checksState: 'failing',
    },
  ],
  nextCursor: 'page-2',
  totalCount: 3,
}

export const COMMITS_PAGE_2: ChangeRequestCommits = {
  commits: [
    {
      oid: 'c2d85aa000000000000000000000000000000003',
      headline: 'docs(memory): note the glab limit',
      authorName: 'M Koval',
      author: { login: 'mkoval' },
      authoredAt: '2026-12-24T00:00:00Z',
      checksState: 'none',
    },
  ],
  nextCursor: null,
  totalCount: 3,
}

export const LOG: ChangeRequestCheckLog = {
  checkId: 'c-2',
  name: 'Typecheck & Lint',
  url: 'https://github.com/acme/tools/actions/runs/1/job/2',
  log: 'error TS2345: Argument of type string\nProcess completed with exit code 1.',
  truncated: true,
  detail: null,
}

export const PATCH: ChangeRequestFilePatch = {
  path: 'src/cli-runner.ts',
  patch: [
    '@@ -38,4 +38,5 @@ export async function runGlabApi(args) {',
    ' export async function runGlabApi(args) {',
    "-  const result = await runCli('glab', args)",
    "+  const result = await runCli('glab', args, { timeoutMs })",
    '+  if (result.timedOut) return timedOut(args)',
    '   return parse(result)',
  ].join('\n'),
  truncated: false,
}

type SectionRequest = string | { readonly section: string; readonly cursor?: string | null }

function ok<T>(value: T) {
  const outcome: ChangeRequestOutcome<T> = { ok: true, value }
  return outcome
}

function sectionValue(request: SectionRequest) {
  if (typeof request === 'string') {
    if (request === 'detail') return PAGE_DETAIL
    if (request === 'checks') return CHECKS
    if (request === 'conversation') return ACTIVITY
    return null
  }
  if (request.section === 'commits') return request.cursor === 'page-2' ? COMMITS_PAGE_2 : COMMITS
  if (request.section === 'check-log') return LOG
  if (request.section === 'patch') return PATCH
  return null
}

/** `readChangeRequest` answering every section of the request above. */
export function answerSection(_target: unknown, request: SectionRequest) {
  const section = typeof request === 'string' ? request : request.section
  const value = sectionValue(request)
  return Promise.resolve({
    section,
    outcome:
      value === null
        ? { ok: false, code: 'unsupported', message: 'Not in this fixture.' }
        : ok(value),
  })
}
