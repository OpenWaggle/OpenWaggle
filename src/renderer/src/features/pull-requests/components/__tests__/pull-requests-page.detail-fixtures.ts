import {
  type ChangeRequestFailure,
  NO_CHANGE_REQUEST_CAPABILITIES,
} from '@shared/types/change-request-driver'
import type {
  ChangeRequestDetail,
  ChangeRequestDiffFile,
} from '@shared/types/change-request-hosted'
import type {
  ChangeRequestPageDetail,
  ChangeRequestSectionRequest,
} from '@shared/types/change-request-page'
import type { ChangeRequestSectionRead } from '@shared/types/linked-change-request'

/*
 * One pull request as the Host reads it, for the page's tests that open the real detail: its
 * detail, one changed file for the Code tab, and "unsupported" for every other section, so the
 * detail draws its header, tabs and Code tab without a fixture of each card.
 */

export const REQUEST_URL = 'https://github.com/acme/tools/pull/10655'
export const REQUEST_KEY = 'github:github.com/acme/tools#10655'

const DETAIL: ChangeRequestDetail = {
  title: 'Bound glab api calls to one minute',
  url: REQUEST_URL,
  baseRef: 'main',
  headRef: 'mk/glab-timeout',
  state: 'open',
  reference: '10655',
  repository: { provider: 'github', host: 'github.com', owner: 'acme', repository: 'tools' },
  number: 10655,
  headCommit: 'a41c9e2b7f00000000000000000000000000beef',
  author: 'mkoval',
  changedFiles: 1,
  additions: 2,
  deletions: 1,
  files: [],
  checks: [],
  reviewDecision: 'review-required',
  mergeability: 'mergeable',
  checksState: 'passing',
  updatedAt: '2026-12-24T03:00:00Z',
  labels: [],
  commentsCount: 0,
  reviewsCount: 0,
  reviewThreadsCount: 0,
  unresolvedReviewThreadsCount: 0,
  merge: { allowed: false, reason: null, methods: ['squash'] },
  body: '',
  requestedReviewers: [],
}

/** The heading the detail draws: the title and the request's number. */
export const DETAIL_HEADING = `${DETAIL.title} #${String(DETAIL.number)}`

/** The request, open, with its code shown here and Close the one write it offers. */
export const PAGE_DETAIL: ChangeRequestPageDetail = {
  detail: DETAIL,
  permissions: null,
  capabilities: { ...NO_CHANGE_REQUEST_CAPABILITIES, diff: true, actions: ['close'] },
  projectPath: null,
}

const CHANGED_FILE: ChangeRequestDiffFile = {
  path: 'src/cli-runner.ts',
  previousPath: null,
  change: 'modified',
  additions: 2,
  deletions: 1,
}

const UNSUPPORTED: ChangeRequestFailure = {
  ok: false,
  code: 'unsupported',
  message: 'Not in this test.',
}

function sectionRead(request: ChangeRequestSectionRequest) {
  const section = typeof request === 'string' ? request : request.section
  const unsupported: ChangeRequestSectionRead = { section, outcome: UNSUPPORTED }
  return unsupported
}

/** `readChangeRequest` answering the request above. */
export async function answerRequest(_target: unknown, request: ChangeRequestSectionRequest) {
  let read = sectionRead(request)
  if (request === 'detail') read = { section: 'detail', outcome: { ok: true, value: PAGE_DETAIL } }
  if (request === 'viewed-files') {
    read = {
      section: 'viewed-files',
      outcome: { ok: true, value: { files: [], truncated: false } },
    }
  }
  if (typeof request !== 'string' && request.section === 'files') {
    const value = { files: [CHANGED_FILE], nextCursor: null }
    read = { section: 'files', outcome: { ok: true, value } }
  }
  return read
}
