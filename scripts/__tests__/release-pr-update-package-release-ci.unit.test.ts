import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APPROVAL_WAITING_RUN,
  ciRuns,
  createFixtures,
  CURRENT_HEAD,
  listed,
  PACKAGE_BRANCH,
  PACKAGE_PR,
  pullRequest,
  REPOSITORY,
  runUpdate,
  STALE_HEAD,
} from './release-pr-update.test-harness'

/*
 * Which CI run the workflow starts on the package release PR's head. GitHub creates a pull request
 * run for every head and holds the one for a head its own token pushed (`action_required`). Only
 * that run's checks count for the ruleset.
 */
describe("the package release PR's CI run after an update", () => {
  let directory = ''

  beforeEach(async () => {
    directory = await createFixtures()
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([listed(PACKAGE_PR, PACKAGE_BRANCH)]),
    )
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  const UPDATE_OF_STALE_PACKAGE_HEAD = `repos/${REPOSITORY}/pulls/${String(PACKAGE_PR)}/update-branch expected_head_sha=${STALE_HEAD}`
  const WAITING_RUN = String(APPROVAL_WAITING_RUN.id)
  const SETTLE_POLLS = 12

  // An earlier run of this workflow can be cancelled between its update and the start of CI.
  it('runs CI on a head that holds the pushed commit but has only a run waiting for approval', async () => {
    await fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.stdout).toContain(`CI started on ${CURRENT_HEAD}`)
  })

  /*
   * #646 on 18 December 2026: package-release.yml's dispatched CI run passed, check by check, on
   * the head, and the pull request stayed blocked with two checks listed. GitHub counts a
   * dispatched run for the commit only. The pull request's own run had to be started.
   */
  it.each([
    ['passed', { event: 'workflow_dispatch', status: 'completed', conclusion: 'success' }],
    ['is going', { event: 'workflow_dispatch', status: 'in_progress', conclusion: null }],
  ] as const)(
    "starts the pull request's run on a head where a dispatched run %s",
    async (_state, run) => {
      await Promise.all([
        fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
        fs.writeFile(path.join(directory, 'ci-runs.json'), ciRuns(run, APPROVAL_WAITING_RUN)),
      ])

      const result = await runUpdate(directory)

      expect(result.passed).toBe(true)
      expect(result.reruns).toEqual([WAITING_RUN])
    },
  )

  it.each([
    ['is going', { event: 'pull_request', status: 'in_progress', conclusion: null }],
    ['has passed', { event: 'pull_request', status: 'completed', conclusion: 'success' }],
  ] as const)('starts nothing on a head whose pull request run %s', async (_state, run) => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(path.join(directory, 'ci-runs.json'), ciRuns(run)),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(`CI already runs or has passed on ${CURRENT_HEAD}`)
  })

  it('reports a pull request run that failed and does not start it again', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(
        path.join(directory, 'ci-runs.json'),
        ciRuns({ event: 'pull_request', status: 'completed', conclusion: 'failure' }),
      ),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `::warning title=CI failed on package release PR #${String(PACKAGE_PR)}::`,
    )
  })

  it.each(['cancelled', 'timed_out', 'startup_failure'] as const)(
    'fails for a pull request run that ended as %s, whose checks never ran',
    async (conclusion) => {
      await Promise.all([
        fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
        fs.writeFile(
          path.join(directory, 'ci-runs.json'),
          ciRuns({ event: 'pull_request', status: 'completed', conclusion }),
        ),
      ])

      const result = await runUpdate(directory)

      expect(result.passed).toBe(false)
      expect(result.reruns).toEqual([])
      expect(result.stdout).toContain(
        `::error title=CI did not run on package release PR #${String(PACKAGE_PR)}::`,
      )
      expect(result.stdout).toContain(`ended as ${conclusion}`)
    },
  )

  // GitHub lists the newest run first, and that one is the head's state.
  it('starts the newest pull request run when an older one of the head failed', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(
        path.join(directory, 'ci-runs.json'),
        ciRuns(APPROVAL_WAITING_RUN, {
          event: 'pull_request',
          status: 'completed',
          conclusion: 'failure',
        }),
      ),
    ])

    expect((await runUpdate(directory)).reruns).toEqual([WAITING_RUN])
  })

  it('starts nothing when the newest pull request run passed after an older one was held', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(
        path.join(directory, 'ci-runs.json'),
        ciRuns(
          { event: 'pull_request', status: 'completed', conclusion: 'success' },
          APPROVAL_WAITING_RUN,
        ),
      ),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.reruns).toEqual([])
  })

  it('waits for a run that GitHub has listed but not yet held for approval', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(
        path.join(directory, 'ci-runs.json'),
        ciRuns({ ...APPROVAL_WAITING_RUN, status: 'queued', conclusion: null }),
      ),
      fs.writeFile(path.join(directory, 'ci-runs-next.json'), ciRuns(APPROVAL_WAITING_RUN)),
    ])

    const result = await runUpdate(directory)

    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.ciReads).toHaveLength(2)
  })

  it('starts nothing for a run that stays queued, which a person or release.yml started', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(
        path.join(directory, 'ci-runs.json'),
        ciRuns({ event: 'pull_request', status: 'queued', conclusion: null }),
      ),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.reruns).toEqual([])
    expect(result.ciReads).toHaveLength(SETTLE_POLLS)
    expect(result.stdout).toContain('waits for a runner: queued none')
  })

  /*
   * The function that starts CI is called as `... || failed=1`, where Bash ignores `set -e`. In
   * the first version a failed read left an empty count, the step read that as "CI already runs",
   * and the job passed with no run on the new head.
   */
  it.each([
    ['does not answer', undefined],
    ['answers with nothing', ''],
    ['lists no run', ciRuns()],
    [
      'lists only a dispatched run',
      ciRuns({ event: 'workflow_dispatch', status: 'completed', conclusion: 'success' }),
    ],
  ] as const)('fails when GitHub %s for the CI runs of the head', async (_what, answer) => {
    await (answer === undefined
      ? fs.rm(path.join(directory, 'ci-runs.json'))
      : fs.writeFile(path.join(directory, 'ci-runs.json'), answer))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.ciReads).toHaveLength(SETTLE_POLLS)
    expect(result.stdout).toContain(
      `::error title=CI was not started for package release PR #${String(PACKAGE_PR)}::`,
    )
    expect(result.stdout).toContain('GitHub listed no pull request CI run for')
  })

  // Another job of this workflow, or a person, started the run between the read and the request.
  it.each(['queued', 'in_progress'] as const)(
    'passes when GitHub refuses to start a run that someone else has started (%s)',
    async (status) => {
      await Promise.all([
        fs.writeFile(path.join(directory, 'rerun'), 'refused'),
        fs.writeFile(
          path.join(directory, 'ci-runs-next.json'),
          ciRuns({ ...APPROVAL_WAITING_RUN, status, conclusion: null }),
        ),
      ])

      const result = await runUpdate(directory)

      expect(result.passed).toBe(true)
      expect(result.stdout).toContain(`CI already runs on ${CURRENT_HEAD}`)
    },
  )

  it('fails when GitHub refuses to start the run and then does not say what state it is in', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'rerun'), 'refused'),
      // The second read finds no such run.
      fs.writeFile(path.join(directory, 'ci-runs-next.json'), ciRuns()),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `GitHub refused to start run ${WAITING_RUN} for ${CURRENT_HEAD}`,
    )
  })

  it('fails and says not to merge when GitHub refuses to start the CI run', async () => {
    await fs.writeFile(path.join(directory, 'rerun'), 'refused')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.stdout).toContain(
      `::error title=CI was not started for package release PR #${String(PACKAGE_PR)}::`,
    )
  })
})
