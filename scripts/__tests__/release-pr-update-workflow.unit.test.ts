import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createFixtures,
  CURRENT_HEAD,
  listed,
  pullRequest,
  PUSHED,
  readWorkflow,
  RELEASE_PR,
  REPOSITORY,
  runUpdate,
  STALE_HEAD,
} from './release-pr-update.test-harness'

describe('the workflow that updates the release PR when main moves', () => {
  let directory = ''

  beforeEach(async () => {
    directory = await createFixtures()
  })

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true })
  })

  const UPDATE_OF_STALE_HEAD = `repos/${REPOSITORY}/pulls/${String(RELEASE_PR)}/update-branch expected_head_sha=${STALE_HEAD}`

  it('runs on every push to main, without waiting behind an earlier run', async () => {
    const workflow = await readWorkflow()

    expect(workflow.on).toEqual({ push: { branches: ['main'] } })
    expect(workflow.concurrency).toEqual({ group: 'release-pr-update', 'cancel-in-progress': true })
  })

  it('runs no code from the repository and holds only the rights a branch update needs', async () => {
    const workflow = await readWorkflow()

    expect(workflow.permissions).toEqual({})
    expect(workflow.jobs.update.permissions).toEqual({
      actions: 'write',
      contents: 'write',
      'pull-requests': 'write',
    })
    expect(workflow.jobs.update.steps.filter((step) => step.uses !== undefined)).toEqual([])
  })

  it('asks GitHub to merge main into a release PR that lacks the pushed commit', async () => {
    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
    // release.yml runs CI on the app release PR's new head.
    expect(result.dispatches).toEqual([])
  })

  it('leaves a release PR that already holds the pushed commit', async () => {
    await fs.writeFile(path.join(directory, 'pull.json'), pullRequest(CURRENT_HEAD))

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
  })

  it('does nothing when no release PR is open', async () => {
    await fs.writeFile(
      path.join(directory, 'pulls.json'),
      JSON.stringify([
        listed(619, 'ow/onboarding-welcome'),
        // A fork's branch can carry the name; its pull request is not the release PR.
        listed(630, 'app-release-v9.9.9', 'someone/OpenWaggle'),
      ]),
    )

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([])
    expect(result.stdout).toContain('No release PR is open.')
  })

  it('passes when the release PR conflicts with main, which GitHub does not merge', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'conflict')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
    expect(result.stdout).toContain('conflicts with main')
  })

  it('reads a conflict from the pull request when the refusal does not name one', async () => {
    await Promise.all([
      fs.writeFile(path.join(directory, 'update'), 'refused'),
      fs.writeFile(path.join(directory, 'pull.json'), pullRequest(STALE_HEAD, 'dirty')),
    ])

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
  })

  it('passes when release.yml updated the branch first', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'other-run-won')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(true)
    expect(result.updates).toEqual([UPDATE_OF_STALE_HEAD])
    expect(result.stdout).toContain(`already holds ${PUSHED}`)
  })

  it('fails and says not to merge when GitHub refuses the update three times', async () => {
    await fs.writeFile(path.join(directory, 'update'), 'refused')

    const result = await runUpdate(directory)

    expect(result.passed).toBe(false)
    expect(result.updates).toEqual(Array.from({ length: 3 }, () => UPDATE_OF_STALE_HEAD))
    expect(result.stdout).toContain(
      `::error title=Release PR #${String(RELEASE_PR)} was not updated::`,
    )
  })
})
