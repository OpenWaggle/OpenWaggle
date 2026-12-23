import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_REPOSITORY,
  messagesOf,
  pullRequestToolsHarness,
} from './pull-request-tools.test-harness'

const CREATES = { create: true, draftRequests: true }

describe('pull_request_create into another repository', () => {
  // Regression: GitHub names a head outside the target by owner alone, so the request looked for
  // the branch in acme/other.
  it('refuses a GitHub request between two repositories of one owner before asking', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      driver: { create },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix', repository: 'acme/other' })

    expect(result).toMatchObject({
      isError: true,
      details: { code: 'unsupported' },
      text: 'acme/app and acme/other have one owner, and OpenWaggle cannot open a request across two repositories of one owner from here. Nothing was created; the user can open it on github.com.',
    })
    expect(authorize).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('opens a GitLab request from the remote project into another of its owner', async () => {
    const gitlab = { ...GITHUB_REPOSITORY, provider: 'gitlab', host: 'gitlab.com' } as const
    const create = vi.fn(async () => ok(detail()))
    const { run, authorize } = pullRequestToolsHarness({
      sessionRepository: gitlab,
      driver: { id: 'gitlab', create },
      capabilities: CREATES,
    })

    const result = await run('pull_request_create', { title: 'Fix', repository: 'acme/other' })

    expect(result.isError).toBe(false)
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        headRef: 'fix',
        headOwner: 'acme',
        headRepository: 'acme/app',
        targetRepository: { ...gitlab, repository: 'other' },
      }),
    )
    expect(messagesOf(authorize)).toEqual([
      'The agent wants to open a request in gitlab.com/acme/other from acme/app:fix, titled "Fix".',
    ])
  })
})

describe('pull_request_update', () => {
  // Regression: the schema offered assignees, and every call that used them was refused.
  it('does not take assignees, and changes nothing when given them', async () => {
    const update = vi.fn(async () => ok(null))
    const { run, tools, authorize } = pullRequestToolsHarness({
      driver: { update },
      capabilities: { edit: true },
    })

    const result = await run('pull_request_update', {
      number: 7,
      title: 'Better',
      assignees: ['ana'],
    })

    expect(JSON.stringify(tools.get('pull_request_update'))).not.toContain('assignee')
    expect(result).toMatchObject({ isError: true, details: { code: 'invalid-target' } })
    expect(result.text).toContain('Invalid pull_request_update arguments')
    expect(authorize).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
