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
  const CI_ON_NEW_HEAD = { ref: PACKAGE_BRANCH, inputs: { head_sha: CURRENT_HEAD } }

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
    expect(result.dispatches).toEqual([CI_ON_NEW_HEAD])
    expect(result.ciReads).toEqual([
      `repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${CURRENT_HEAD}&per_page=100`,
    ])
  })

  it('leaves the branch of a fork that carries the name', async () => {
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([listed(630, PACKAGE_BRANCH, 'someone/OpenWaggle')]),
    )

    const result = await runUpdate(directory)

    expect(result.updates).toEqual([])
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain('No release PR is open.')
  })

  // An earlier run of this workflow can be cancelled between its update and its dispatch.
  it('runs CI on a head that holds the pushed commit but has only a run waiting for approval', async () => {
    await fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
    expect(result.dispatches).toEqual([CI_ON_NEW_HEAD])
  })

  // A second dispatch for one head cancels the first, which package-release.yml may be watching.
  it.each([
    [
      'a dispatched run is going',
      { event: 'workflow_dispatch', status: 'in_progress', conclusion: null },
    ],
    [
      'a dispatched run is queued',
      { event: 'workflow_dispatch', status: 'queued', conclusion: null },
    ],
    [
      "a person's push is being checked",
      { event: 'pull_request', status: 'in_progress', conclusion: null },
    ],
    [
      'a run has passed',
      { event: 'workflow_dispatch', status: 'completed', conclusion: 'success' },
    ],
  ] as const)('starts no second CI run on a head where %s', async (_state, run) => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(path.join(directory, 'ci-runs.json'), ciRuns(APPROVAL_WAITING_RUN, run)),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(`CI already runs or has passed on ${CURRENT_HEAD}`)
  })

  it.each([
    // The approval-gated run can show as queued for a moment before GitHub settles it.
    [
      'is queued and will wait for approval',
      { event: 'pull_request', status: 'queued', conclusion: null },
    ],
    ['failed', { event: 'workflow_dispatch', status: 'completed', conclusion: 'failure' }],
    ['was cancelled', { event: 'workflow_dispatch', status: 'completed', conclusion: 'cancelled' }],
  ] as const)('runs CI on a head whose only run %s', async (_state, run) => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
      fs.writeFile(path.join(directory, 'ci-runs.json'), ciRuns(run)),
    ])

    expect((await runUpdate(directory)).dispatches).toEqual([CI_ON_NEW_HEAD])
  })

  /*
   * The function that starts CI is called as `... || failed=1`, where Bash ignores `set -e`. A
   * failed read left an empty count, the step read that as "CI already runs", and the job passed
   * with no run on the new head.
   */
  it('fails when GitHub does not list the CI runs of the head', async () => {
    await fs.rm(path.join(directory, 'ci-runs.json'))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(
      `::error title=CI was not started for package release PR #${String(PACKAGE_PR)}::`,
    )
    expect(result.stdout).toContain('GitHub did not list the CI runs of')
  })

  it('fails when GitHub answers the CI run count with nothing', async () => {
    await fs.writeFile(path.join(directory, 'ci-runs.json'), '')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain('GitHub did not list the CI runs of')
  })

  it('fails when the pull request cannot be read', async () => {
    await fs.rm(path.join(directory, 'pull.json'))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.dispatches).toEqual([])
  })

  it('waits for the pull request to show its new head before it starts CI', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'accepted-late')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.dispatches).toEqual([CI_ON_NEW_HEAD])
    expect(result.stdout).toContain(
      `Waiting for package release PR #${String(PACKAGE_PR)} to show a head that holds`,
    )
  })

  it('fails when GitHub does not say whether the new head holds the pushed commit', async () => {
    await fs.rm(path.join(directory, `compare-${CURRENT_HEAD}.json`))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Package release PR #${String(PACKAGE_PR)} has no CI run on its new head::`,
    )
  })

  it('fails when the updated pull request cannot be read back', async () => {
    await fs.rm(path.join(directory, 'pull-after.json'))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Package release PR #${String(PACKAGE_PR)} has no CI run on its new head::`,
    )
  })

  it('starts no CI for a package release PR that conflicts with main', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'conflict')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(
      `Package release PR #${String(PACKAGE_PR)} conflicts with main, so GitHub does not merge it.`,
    )
  })

  it('fails and says not to merge when GitHub refuses the update three times', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'refused')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.dispatches).toEqual([])
    expect(result.stdout).toContain(
      `::error title=Release PR #${String(PACKAGE_PR)} was not updated::`,
    )
  })

  it('fails and says not to merge when GitHub refuses the CI dispatch', async () => {
    await fs.writeFile(path.join(directory, 'dispatch'), 'refused')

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
    expect(result.dispatches).toEqual([])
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
