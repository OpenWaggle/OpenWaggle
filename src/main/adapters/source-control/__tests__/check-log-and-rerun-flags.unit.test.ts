import { describe, expect, it } from 'vitest'
import { type SourceCiJob, toChecks } from '../tanstack-source-driver/source-driver-check-runs'

/*
 * Whether a TanStack Source check has a log OpenWaggle can read and can be re-run here: both are
 * addressed by the Source CI job's run (source-driver-checks.ts), so a check synced from GitHub,
 * or a job whose run the head's runs did not list, has neither.
 */

const JOB: SourceCiJob = { runId: 'run-1', workflow: 'ci', key: 'test', attempt: 1 }

describe("a TanStack Source check's log and re-run", () => {
  it('are there for a Source CI job whose run was listed, and not for anything else', () => {
    const checks = toChecks(
      [
        { jobId: 'job-11', name: 'test', status: 'completed', conclusion: 'failure' },
        { jobId: 'job-12', name: 'lint', status: 'completed', conclusion: 'success' },
        { name: 'Lint', status: 'completed', conclusion: 'failure', source: 'github' },
      ],
      new Set(),
      new Map([['job-11', JOB]]),
    )

    expect(checks.map(({ id, hasLog, rerunnable }) => ({ id, hasLog, rerunnable }))).toEqual([
      { id: 'job:job-11', hasLog: true, rerunnable: true },
      { id: 'job:job-12', hasLog: false, rerunnable: false },
      { id: 'check:github:Lint', hasLog: false, rerunnable: false },
    ])
  })
})
