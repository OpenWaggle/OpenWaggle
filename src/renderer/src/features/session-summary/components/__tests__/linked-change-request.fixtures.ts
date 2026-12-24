import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'

export const SESSION = SessionId('session-1')
export const OPEN_URL = 'https://github.com/o/r/pull/52'
export const MERGED_URL = 'https://github.com/o/r/pull/51'
export const PLAIN_URL = 'https://git.example.org/team/app/-/reviews/12'

/** A Host link as `linked-change-requests:list` answers it. */
export function link(overrides: Partial<LinkedChangeRequest> = {}) {
  const value: LinkedChangeRequest = {
    sessionId: SESSION,
    key: 'github:github.com/o/r#52',
    identity: {
      provider: 'github',
      host: 'github.com',
      owner: 'o',
      repository: 'r',
      number: 52,
      url: OPEN_URL,
    },
    source: 'branch',
    linkedAt: 1,
    snapshot: {
      title: 'Fix flaky worktree removal test',
      state: 'open',
      headRef: 'fix',
      baseRef: 'main',
      checks: { passed: 5, failed: 2, pending: 0, failedNames: ['Integration', 'Node'] },
      reviewDecision: 'review-required',
      unresolvedCommentCount: 1,
      updatedAt: 1,
      readAt: 2,
    },
    watch: null,
    ...overrides,
  }
  return value
}

export const MERGED_LINK = link({
  key: 'github:github.com/o/r#51',
  identity: {
    provider: 'github',
    host: 'github.com',
    owner: 'o',
    repository: 'r',
    number: 51,
    url: MERGED_URL,
  },
  source: 'person',
  snapshot: {
    title: 'Sidebar fold amendments',
    state: 'merged',
    headRef: 'fold',
    baseRef: 'main',
    checks: { passed: 7, failed: 0, pending: 0, failedNames: [] },
    reviewDecision: 'approved',
    unresolvedCommentCount: 0,
    updatedAt: 1,
    readAt: 2,
  },
})

/** A request on a host with no driver: only its address is known. */
export const PLAIN_LINK = link({
  key: 'url:git.example.org/team/app/-/reviews/12',
  identity: {
    provider: null,
    host: 'git.example.org',
    owner: null,
    repository: null,
    number: null,
    url: PLAIN_URL,
  },
  source: 'person',
  snapshot: null,
})
