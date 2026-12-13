import { SchemaParse } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { headCommitChecks } from '../watch-github'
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
