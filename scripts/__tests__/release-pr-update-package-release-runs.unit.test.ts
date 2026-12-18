import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APPROVAL_WAITING_RUN,
  createFixtures,
  CURRENT_HEAD,
  listed,
  PACKAGE_BRANCH,
  PACKAGE_PR,
  pullRequest,
  readWorkflow,
  RELEASE_PR,
  REPOSITORY,
  runUpdate,
  STALE_HEAD,
} from './release-pr-update.test-harness'

/*
 * package-release.yml works on the same branch: Release Please may rebuild it, the run pushes the
 * package docs on top and waits for that head. An update of the branch in the middle of that fails
 * its push or its wait. The CI run it dispatches reports on the commit, not on the pull request, so
 * the pull request's own run still has to be started once it has finished.
 */
describe('the package release PR update while package-release.yml runs', () => {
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
  const NOT_UPDATED = `::error title=Package release PR #${String(PACKAGE_PR)} was not updated::`
  const CI_NOT_STARTED = `::error title=CI was not started for package release PR #${String(PACKAGE_PR)}::`

  const WAIT_POLLS = 120

  function packageReleaseRuns(...answers: readonly string[]) {
    return fs.writeFile(path.join(directory, 'package-release-runs'), `${answers.join('\n')}\n`)
  }

  it('waits for an unfinished package-release.yml run, then updates the branch and runs CI', async () => {
    await packageReleaseRuns('1', '2', '0')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.stdout).toContain('waiting for it to finish (2/120)')
  })

  it('runs CI once package-release.yml has finished', async () => {
    await Promise.all([
      packageReleaseRuns('1', '0'),
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD)),
    ])

    const result = await runUpdate(directory)

    expect(result.updates).toEqual([])
    expect(result.reruns).toEqual([WAITING_RUN])
  })

  it('leaves the branch alone and fails when package-release.yml does not finish', async () => {
    await packageReleaseRuns('1')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual([])
    expect(result.reruns).toEqual([])
    expect(result.packageReleaseReads).toHaveLength(WAIT_POLLS)
    expect(result.stdout).toContain(NOT_UPDATED)
  })

  // Each poll sleeps 20 seconds and asks GitHub once; the job must outlast them to report itself.
  it('gives the job more time than its longest wait', async () => {
    const SECONDS_PER_POLL = 25
    const job = (await readWorkflow()).jobs.update

    expect(job['timeout-minutes'] * 60).toBeGreaterThan(WAIT_POLLS * SECONDS_PER_POLL + 300)
  })

  it('counts the polls of every round against one wait', async () => {
    // Two polls, a run that starts before CI does, then one that never finishes.
    await packageReleaseRuns('1', '0', '1')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.packageReleaseReads).toHaveLength(WAIT_POLLS + 1)
    expect(result.stdout).toContain(NOT_UPDATED)
  })

  it('updates the app release PR before it waits for package-release.yml', async () => {
    await Promise.all([
      packageReleaseRuns('1'),
      fs.writeFile(
        path.join(directory, 'pulls.json'),
        JSON.stringify([
          listed(PACKAGE_PR, PACKAGE_BRANCH),
          listed(RELEASE_PR, 'app-release-v1.0.0-beta.56'),
        ]),
      ),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.events.slice(0, 2)).toEqual([
      `update of #${String(RELEASE_PR)}`,
      'package-release.yml runs read',
    ])
    expect(result.events.filter((event) => event.startsWith('update'))).toHaveLength(1)
  })

  it('keeps waiting when GitHub does not list the runs, and goes on once it does', async () => {
    await packageReleaseRuns('fail', 'blank', '0')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.packageReleaseReads.slice(0, 3)).toEqual(['fail', 'blank', '0'])
    expect(result.reruns).toEqual([WAITING_RUN])
  })

  it.each(['fail', 'blank'])(
    'leaves the branch alone and fails when GitHub never lists the runs (%s)',
    async (answer) => {
      await packageReleaseRuns(answer)

      const result = await runUpdate(directory)

      expect(result.passed).toBe(false)
      expect(result.updates).toEqual([])
      expect(result.stdout).toContain(NOT_UPDATED)
    },
  )

  // GitHub can list a run a few seconds after the push that started it.
  it('starts over when package-release.yml starts between the update and the start of CI', async () => {
    await packageReleaseRuns('0', '1', '1', '0')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_PACKAGE_HEAD])
    expect(result.reruns).toEqual([WAITING_RUN])
    expect(result.stdout).toContain('starting over (1/3)')
    // CI started only after a read that showed no unfinished run.
    expect(result.packageReleaseReads).toEqual(['0', '1', '1', '0', '0'])
  })

  it('starts no CI and fails when package-release.yml keeps starting', async () => {
    await packageReleaseRuns('0', '1', '0', '1', '0', '1')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(CI_NOT_STARTED)
  })

  it.each(['fail', 'blank'])(
    'starts no CI and fails when the look before the start of CI gets no list (%s)',
    async (answer) => {
      await packageReleaseRuns('0', answer)

      const result = await runUpdate(directory)

      expect(result.passed).toBe(false)
      expect(result.reruns).toEqual([])
      expect(result.stdout).toContain(CI_NOT_STARTED)
    },
  )

  it('does nothing for a pull request that merged while package-release.yml ran', async () => {
    await fs.writeFile(
      path.join(directory, 'pull.json'),
      pullRequest(STALE_HEAD, 'unknown', 'closed'),
    )

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
    expect(result.reruns).toEqual([])
    expect(result.stdout).toContain(`Package release PR #${String(PACKAGE_PR)} is closed now`)
  })
})
