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
