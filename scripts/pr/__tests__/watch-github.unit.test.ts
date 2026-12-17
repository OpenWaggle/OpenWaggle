import { SchemaParse } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { fetchCheckNotes, headCommitChecks } from '../watch-github'
import { HeadCommitSchema } from '../watch-schemas'

const RUN = {
  conclusion: 'SUCCESS',
  databaseId: 101,
  detailsUrl: 'https://github.com/o/r/actions/runs/7/job/101',
  isRequired: true,
  name: 'Unit Tests',
  status: 'COMPLETED',
}

function headCommit(checkRuns: readonly unknown[]) {
  return SchemaParse.decodeUnknownSync(HeadCommitSchema)({
    checkSuites: {
      nodes: [
        {
          app: { slug: 'github-actions' },
          checkRuns: { nodes: checkRuns },
          workflowRun: { databaseId: 7, workflow: { name: 'CI' } },
        },
      ],
    },
    oid: 'abc',
    status: null,
  })
}

describe("pr:watch's reading of the head commit's checks", () => {
  it('reads each check run with its workflow', () => {
    expect(headCommitChecks(headCommit([RUN]))).toEqual({
      checkRuns: [
        {
          appSlug: 'github-actions',
          conclusion: 'SUCCESS',
          id: 101,
          isRequired: true,
          name: 'Unit Tests',
          runId: 7,
          status: 'COMPLETED',
          url: 'https://github.com/o/r/actions/runs/7/job/101',
          workflowName: 'CI',
        },
      ],
      statusContexts: [],
      unreadCheckRuns: 0,
    })
  })

  // The response that crashed pr:watch: `checkRuns.nodes` held a null beside the readable runs.
  it('counts a check run GitHub lists as null instead of failing or dropping it', () => {
    const checks = headCommitChecks(headCommit([null, RUN, null]))

    expect(checks.checkRuns.map((run) => run.id)).toEqual([101])
    expect(checks.unreadCheckRuns).toBe(2)
  })

  it('reads a commit GitHub has no checks for as none', () => {
    expect(headCommitChecks(undefined)).toEqual({
      checkRuns: [],
      statusContexts: [],
      unreadCheckRuns: 0,
    })
  })
})

describe("pr:watch's reading of the notes checks left on files", () => {
  const COVERAGE_NOTE =
    'coverage-uniqueness advisory: another test already covers every statement and branch arm it covers'
  const RUNS = [
    {
      check_runs: [
        {
          conclusion: 'success',
          html_url: 'https://github.com/o/r/runs/1',
          id: 1,
          name: 'New test coverage uniqueness (advisory)',
          output: { annotations_count: 1 },
          status: 'completed',
        },
        {
          conclusion: 'success',
          html_url: 'https://github.com/o/r/runs/2',
          id: 2,
          name: 'Performance timings (Linux A/B)',
          output: { annotations_count: 1 },
          status: 'completed',
        },
        {
          conclusion: 'failure',
          html_url: 'https://github.com/o/r/runs/4',
          id: 4,
          name: 'Lint',
          output: { annotations_count: 1 },
          status: 'completed',
        },
        {
          conclusion: 'success',
          html_url: 'https://github.com/o/r/runs/3',
          id: 3,
          name: 'Unit Tests',
          output: { annotations_count: 0 },
          status: 'completed',
        },
      ],
    },
  ]
  // One page each, as `gh api --paginate --slurp` returns them.
  const ANNOTATIONS = new Map([
    [
      'repos/{owner}/{repo}/check-runs/1/annotations?per_page=100',
      [
        [
          {
            annotation_level: 'notice',
            message: COVERAGE_NOTE,
            path: 'scripts/__tests__/new.integration.test.ts',
            start_line: 1,
          },
        ],
      ],
    ],
    [
      'repos/{owner}/{repo}/check-runs/2/annotations?per_page=100',
      [
        [
          {
            annotation_level: 'notice',
            message: 'builds took 74 s',
            path: '.github',
            start_line: 17,
          },
        ],
      ],
    ],
  ])

  it('reads the notes on files, asking only for finished checks that passed and have annotations', () => {
    const asked: string[] = []
    const notes = fetchCheckNotes('abc', (endpoint) => {
      asked.push(endpoint)
      return endpoint.includes('/commits/') ? RUNS : ANNOTATIONS.get(endpoint)
    })

    expect(notes.unread).toBeUndefined()
    expect(notes.notes).toEqual([
      {
        check: 'New test coverage uniqueness (advisory)',
        level: 'notice',
        line: 1,
        message: COVERAGE_NOTE,
        path: 'scripts/__tests__/new.integration.test.ts',
        url: 'https://github.com/o/r/runs/1',
      },
    ])
    expect(asked).toEqual([
      'repos/{owner}/{repo}/commits/abc/check-runs?per_page=100',
      'repos/{owner}/{repo}/check-runs/1/annotations?per_page=100',
      'repos/{owner}/{repo}/check-runs/2/annotations?per_page=100',
    ])
  })

  it('reports a failed read instead of throwing, so the snapshot still prints', () => {
    const notes = fetchCheckNotes('abc', () => {
      throw new Error('HTTP 403: API rate limit exceeded\nmore detail')
    })

    expect(notes).toEqual({ notes: [], unread: 'HTTP 403: API rate limit exceeded' })
  })
})
