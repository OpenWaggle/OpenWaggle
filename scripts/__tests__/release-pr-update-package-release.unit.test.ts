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
  RELEASE_PR,
  REPOSITORY,
  runUpdate,
  STALE_HEAD,
} from './release-pr-update.test-harness'

/*
 * #628 on 17 December 2026 (run 50070488713): the package release PR was merged 101 commits
 * behind main. CI had attested the tree of its head, the merged tree was another one, and
 * package-release.yml found no artifact to publish. This workflow only knew the app release PR.
 */
describe('the workflow that updates the package release PR when main moves', () => {
  let directory = ''

  beforeEach(async () => {
    directory = await createFixtures()
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  const UPDATE_OF_STALE_PACKAGE_HEAD = `repos/${REPOSITORY}/pulls/${String(PACKAGE_PR)}/update-branch expected_head_sha=${STALE_HEAD}`
  const WAITING_RUN = String(APPROVAL_WAITING_RUN.id)
  const SETTLE_POLLS = 12

  beforeEach(async () => {
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([listed(619, 'ow/onboarding-welcome'), listed(PACKAGE_PR, PACKAGE_BRANCH)]),
    )
  })

  it('merges main into a stale package release PR and runs CI on its new head', async () => {
    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.ciReads).toEqual([
      `repos/${REPOSITORY}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${CURRENT_HEAD}&per_page=20`,
    ])
  })

  it('leaves the branch of a fork that carries the name', async () => {
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([listed(630, PACKAGE_BRANCH, 'someone/OpenWaggle')]),
    )

    const result = await runUpdate(directory)

    expect(result.updates).toEqual([])
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain('No release PR is open.')
  })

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

  it.each(['failure', 'cancelled'] as const)(
    'reports a pull request run that ended as %s and does not start it again',
    async (conclusion) => {
      await Promise.all([
        fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
        fs.writeFile(
          path.join(directory, 'ci-runs.json'),
          ciRuns({ event: 'pull_request', status: 'completed', conclusion }),
        ),
      ])

      const result = await runUpdate(directory)

      expect(result.passed).toBe(true)
      expect(result.reruns).toEqual([])
      expect(result.stdout).toContain(
        `::warning title=CI did not pass on package release PR #${String(PACKAGE_PR)}::`,
      )
      expect(result.stdout).toContain(`ended as ${conclusion}`)
    },
  )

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

  it('fails when the pull request cannot be read', async () => {
    await fs.rm(path.join(directory, 'pull.json'))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
  })

  it('waits for the pull request to show its new head before it starts CI', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'accepted-late')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.stdout).toContain(
      `Waiting for package release PR #${String(PACKAGE_PR)} to show a head that holds`,
    )
  })

  it('fails when GitHub does not say whether the new head holds the pushed commit', async () => {
    await fs.rm(path.join(directory, `compare-${CURRENT_HEAD}.json`))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Package release PR #${String(PACKAGE_PR)} has no CI run on its new head::`,
    )
  })

  it('fails when the updated pull request cannot be read back', async () => {
    await fs.rm(path.join(directory, 'pull-after.json'))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Package release PR #${String(PACKAGE_PR)} has no CI run on its new head::`,
    )
  })

  it('starts no CI for a package release PR that conflicts with main', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'conflict')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `Package release PR #${String(PACKAGE_PR)} conflicts with main, so GitHub does not merge it.`,
    )
  })

  it('fails and says not to merge when GitHub refuses the update three times', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'refused')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Release PR #${String(PACKAGE_PR)} was not updated::`,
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

  it('fails when the branch never shows a head that holds the pushed commit', async () => {
    // GitHub accepted the update, and the pull request still reports the old head.
    await fs.writeFile(path.join(directory, 'pull-after.json'), pullRequest(STALE_HEAD))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Package release PR #${String(PACKAGE_PR)} has no CI run on its new head::`,
    )
  })

  it('updates both release PRs when both are open', async () => {
    await Promise.all([
      fs.writeFile(
        path.join(directory, 'pulls.json'),
        // The app release PR goes first whatever the order: the package one may have to wait.
        JSON.stringify([
          listed(PACKAGE_PR, PACKAGE_BRANCH),
          listed(RELEASE_PR, 'app-release-v1.0.0-beta.56'),
        ]),
      ),
      // One head fixture serves both pull requests: neither update moves it here.
      fs.writeFile(path.join(directory, 'pull-after.json'), pullRequest(STALE_HEAD)),
    ])

    const result = await runUpdate(directory)

    expect(result.updates).toEqual([
      `repos/${REPOSITORY}/pulls/${String(RELEASE_PR)}/update-branch expected_head_sha=${STALE_HEAD}`,
      UPDATE_OF_STALE_PACKAGE_HEAD,
    ])
  })
})
