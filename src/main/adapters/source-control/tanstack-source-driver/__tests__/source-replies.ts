import { createTanstackSourceChangeRequests } from '../tanstack-source-change-requests'
import {
  BASE,
  fakeCredentials,
  fakeSource,
  type FakeReply,
  HEAD,
  HOST,
  reply,
  T0,
} from './source-fake-server'

/*
 * TanStack Source replies cut down by hand from live GET replies on source.tanstack.com, with
 * invented names. Fields the driver does not read are kept in a few, as Source sends them.
 */

/** A row of `GET /pulls`, synced from GitHub as most rows on the host are. */
export function pullRow(overrides: object = {}) {
  return {
    number: 7,
    title: 'Add the thing',
    state: 'open',
    visibility: 'public',
    moderation: 'visible',
    author: 'mona',
    agent: null,
    labels: ['bug'],
    assignees: [],
    comments: 3,
    createdAt: T0,
    updatedAt: T0 + 60_000,
    closedAt: null,
    base: 'main',
    head: 'refs/pull/7/head',
    headSha: HEAD,
    githubHeadLabel: 'feature/thing',
    draft: false,
    buckets: { ease: 'easy', areas: ['src'] },
    ...overrides,
  }
}

/** `GET /pulls/{n}`. */
export function pull(overrides: object = {}) {
  return {
    ...pullRow(),
    screening: { reasons: [], scores: { spam: 0.01 } },
    autoMerge: null,
    autoMergeRefusal: null,
    mergeQueue: null,
    reviewRequests: ['hubot'],
    locked: false,
    body: 'It adds the thing.',
    headRepo: 'acme/app',
    baseSha: BASE,
    mergeCommitSha: null,
    mergedAt: null,
    mergedBy: null,
    mergeable: true,
    changedFiles: 2,
    changedLines: 12,
    tooLarge: false,
    htmlUrl: `https://${HOST}/@acme/app/pull/7`,
    ...overrides,
  }
}

/** The read of the pull a read keyed by its number makes first, to leave a held one out. */
export const VISIBLE = reply(pull())

/** `GET /check-runs?sha=`: one Source CI job and one check synced from GitHub. */
export function checkRuns() {
  return [
    {
      view: 'full',
      jobId: 'job-11',
      name: 'test',
      status: 'completed',
      conclusion: 'failure',
      startedAt: T0,
      completedAt: T0 + 90_000,
      summary: '2 tests failed',
      artifacts: [],
      contract: null,
      url: `https://${HOST}/@acme/app/ci/runs/run-5/jobs/test`,
      source: null,
    },
    {
      view: 'full',
      jobId: '',
      name: 'Lint',
      status: 'completed',
      conclusion: 'success',
      startedAt: null,
      completedAt: T0 + 30_000,
      summary: '',
      artifacts: [],
      contract: null,
      url: 'https://github.com/acme/app/actions/runs/9/job/12',
      source: 'github',
    },
  ]
}

/** `GET /pulls/{n}/checks`. */
export function mergeChecks(overrides: object = {}) {
  return {
    base: 'main',
    headSha: HEAD,
    rules: null,
    checks: [{ name: 'github:Lint', state: 'passed', reason: 'It passed on GitHub', jobId: null }],
    upToDate: false,
    reviews: null,
    mayMerge: true,
    refusal: null,
    ...overrides,
  }
}

/** `GET /pulls/{n}/files`. */
export function files(overrides: object = {}) {
  return {
    baseSha: BASE,
    headSha: HEAD,
    mergeBaseSha: BASE,
    available: true,
    unavailable: null,
    tooLarge: null,
    truncated: false,
    files: [
      {
        path: 'src/thing.ts',
        status: 'added',
        newOid: 'f1',
        binary: false,
        additions: 10,
        deletions: 0,
        truncated: false,
      },
      {
        path: 'src/new-name.ts',
        oldPath: 'src/old-name.ts',
        status: 'renamed',
        binary: false,
        additions: 1,
        deletions: 1,
        truncated: false,
      },
    ],
    ...overrides,
  }
}

/** A driver over the fake server, as @mona from the src CLI. */
export function sourceDriver(replies: FakeReply[]) {
  const server = fakeSource(replies)
  const credentials = fakeCredentials()
  const onUnauthorized = () => undefined
  const { driver, tokenLogin } = createTanstackSourceChangeRequests({
    fetch: server.fetch,
    credentialFor: credentials.credentialFor,
    onUnauthorized,
    now: () => T0,
  })
  return { driver, tokenLogin, requests: server.requests, asked: credentials.asked }
}
