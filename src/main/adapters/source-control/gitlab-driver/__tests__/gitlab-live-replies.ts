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
export function liveAnswer(
  status: number,
  body: unknown,
  stderr = '',
  extra: readonly string[] = [],
) {
  const text = JSON.stringify(body)
  const headers = [
    ...extra,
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

const LIVE_HEAD = '1a2b3c4d5e6f1a2b3c4d5e6f1a2b3c4d5e6f1a2b'

function liveJob(id: number, name: string, status: string) {
  return {
    id: `gid://gitlab/Ci::Build/${id}`,
    name,
    status,
    allowFailure: false,
    webPath: `/acme/tools/widgets/-/jobs/${id}`,
    startedAt: '2027-01-04T08:00:10Z',
    finishedAt: '2027-01-04T08:00:20Z',
    stage: { name: 'test' },
  }
}

/** The checks query of a request whose head pipeline ran three jobs, two failing. */
export const LIVE_CHECKS = liveAnswer(200, {
  data: {
    project: {
      onlyAllowMergeIfPipelineSucceeds: false,
      mergeRequest: {
        diffHeadSha: LIVE_HEAD,
        headPipeline: {
          id: 'gid://gitlab/Ci::Pipeline/900',
          iid: '2',
          status: 'FAILED',
          path: '/acme/tools/widgets/-/pipelines/900',
          startedAt: '2027-01-04T08:00:05Z',
          finishedAt: '2027-01-04T08:00:20Z',
          jobs: {
            pageInfo: { hasNextPage: false },
            nodes: [
              liveJob(903, 'fail-too', 'FAILED'),
              liveJob(902, 'fail', 'FAILED'),
              liveJob(901, 'pass', 'SUCCESS'),
            ],
          },
        },
      },
    },
  },
})

function liveStatus(id: number, name: string, status: string) {
  return {
    id,
    sha: LIVE_HEAD,
    ref: 'fail/checks',
    status,
    name,
    target_url: null,
    description: null,
    created_at: '2027-01-04T08:00:00.000Z',
    started_at: '2027-01-04T08:00:10.000Z',
    finished_at: '2027-01-04T08:00:20.000Z',
    allow_failure: false,
    coverage: null,
    pipeline_id: 900,
    author: { id: 7, username: 'mona', name: 'Mona Lisa', state: 'active' },
  }
}

/** The head commit's statuses: the same three jobs, as GitLab lists every CI job. */
export const LIVE_STATUSES = liveAnswer(200, [
  liveStatus(901, 'pass', 'success'),
  liveStatus(902, 'fail', 'failed'),
  liveStatus(903, 'fail-too', 'failed'),
])

/** A retry of a job that was already retried, as GitLab and glab answer it. */
export const LIVE_NOT_RETRYABLE = liveAnswer(
  403,
  { message: '403 Forbidden - Job is not retryable' },
  'glab: 403 Forbidden - Job is not retryable (HTTP 403)\n',
)

/** A job's retry, answered with the new job. */
export const LIVE_RETRIED = liveAnswer(201, { id: 905, status: 'pending', name: 'fail-too' })

/** `MergeRequest` as the detail selection read it, after a push to the target branch. */
export function liveDetailNode(overrides: object = {}) {
  return {
    ...liveSummaryNode({ detailedMergeStatus: 'UNCHECKED' }),
    headPipeline: {
      status: 'SUCCESS',
      jobs: {
        nodes: [{ name: 'pass', status: 'SUCCESS', webPath: '/acme/tools/widgets/-/jobs/901' }],
      },
    },
    id: 'gid://gitlab/MergeRequest/700',
    description: 'Sandbox request.',
    sourceProjectId: 11,
    targetProjectId: 11,
    sourceProject: { fullPath: 'acme/tools/widgets' },
    squashOnMerge: false,
    squashReadOnly: false,
    autoMergeEnabled: false,
    divergedFromTargetBranch: true,
    userNotesCount: 0,
    resolvableDiscussionsCount: 0,
    resolvedDiscussionsCount: 0,
    diffRefs: { baseSha: '9f8e7d6c5b4a9f8e7d6c5b4a9f8e7d6c5b4a9f8e' },
    diffStatsSummary: { additions: 1, deletions: 0, fileCount: 1 },
    diffStats: [{ path: 'no-ci.txt', additions: 1, deletions: 0 }],
    userPermissions: { canMerge: true },
    ...overrides,
  }
}

/** The one-request REST read, cut to the fields that matter here. */
export const LIVE_REST_REQUEST = liveAnswer(200, {
  iid: 6,
  merge_status: 'unchecked',
  detailed_merge_status: 'unchecked',
})

/** A merge GitLab cannot make now: no pipeline where one must pass, or a draft's squash merge. */
export const LIVE_NOT_ALLOWED = liveAnswer(
  405,
  { message: '405 Method Not Allowed' },
  'glab: 405 Method Not Allowed (HTTP 405)\n',
)

function liveDiff(path: string, diff: string, change: object = {}) {
  return {
    diff,
    collapsed: false,
    too_large: false,
    new_path: path,
    old_path: path,
    a_mode: '100644',
    b_mode: '100644',
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    generated_file: false,
    ...change,
  }
}

/** A request's `diffs` page: a binary file changed, a binary file added, a text file renamed. */
export const LIVE_DIFFS = liveAnswer(
  200,
  [
    liveDiff('assets/pixel.png', 'Binary files a/assets/pixel.png and b/assets/pixel.png differ\n'),
    liveDiff('assets/second.png', 'Binary files /dev/null and b/assets/second.png differ\n', {
      new_file: true,
      a_mode: '0',
    }),
    {
      ...liveDiff(
        'docs/guide.md',
        '@@ -1,3 +1,5 @@\n # Notes\n \n Notes about the widgets.\n+\n+A guide now.\n',
      ),
      old_path: 'docs/notes.md',
      renamed_file: true,
    },
  ],
  '',
  ['X-Next-Page: ', 'X-Page: 1', 'X-Per-Page: 100', 'X-Total: 3', 'X-Total-Pages: 1'],
)

/** A system note as the activity query reads it. */
function liveSystemNote(id: number, body: string, action: string) {
  return {
    id: `gid://gitlab/Discussion/${id}`,
    resolvable: false,
    resolved: false,
    notes: {
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: `gid://gitlab/Note/${id}`,
          body,
          system: true,
          createdAt: '2027-01-04T08:10:00Z',
          lastEditedAt: '2027-01-04T08:10:00Z',
          url: `https://${LIVE_HOST}/acme/tools/widgets/-/merge_requests/6#note_${id}`,
          author: AUTHOR,
          systemNoteMetadata: { action },
          userPermissions: { adminNote: false, createNote: true, resolveNote: true },
          awardEmoji: { nodes: [] },
          position: null,
        },
      ],
    },
  }
}

/** The activity of a request marked ready and moved to another target branch. */
export const LIVE_ACTIVITY = liveAnswer(200, {
  data: {
    currentUser: { username: 'mona' },
    project: {
      mergeRequest: {
        diffHeadSha: LIVE_HEAD,
        updatedAt: '2027-01-04T08:20:00Z',
        approvedBy: { nodes: [] },
        reviewers: { nodes: [] },
        discussions: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            liveSystemNote(801, 'marked this merge request as **ready**', 'title'),
            liveSystemNote(802, 'changed target branch from `main` to `feature/next`', 'branch'),
          ],
        },
      },
    },
  },
})
