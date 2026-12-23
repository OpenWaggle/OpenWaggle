import { isMatching, P } from '@diegogbrisa/ts-match'
import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import { parsed, pullRequestToolsHarness } from './pull-request-tools.test-harness'

const HEAD = 'abc1234def5678'
const withHead = { detail: async () => ok(detail({ headCommit: HEAD })) }

/** The grant each request to the user named. */
function scopeOf(authorize: { readonly mock: { readonly calls: readonly unknown[][] } }) {
  return authorize.mock.calls.map(([request]) =>
    isMatching({ scopeKey: { requesterId: P.string, resource: P.string } }, request)
      ? request.scopeKey
      : null,
  )
}

describe('pull_request_merge', () => {
  it('refuses a merge without the head commit the agent read, and asks nothing', async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({ driver: withHead })

    const result = await run('pull_request_merge', { number: 7 })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('needs expectedHeadCommit')
    expect(result.text).toContain('Read the request again')
    expect(authorize).not.toHaveBeenCalled()
    expect(driver.runAction).not.toHaveBeenCalled()
  })

  it('refuses a merge when the head moved, before asking the user', async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({ driver: withHead })

    const result = await run('pull_request_merge', { number: 7, expectedHeadCommit: 'fff0000' })

    expect(result.isError).toBe(true)
    expect(result.details).toMatchObject({ code: 'head-moved' })
    expect(result.text).toContain('pull_request_read')
    expect(authorize).not.toHaveBeenCalled()
    expect(driver.runAction).not.toHaveBeenCalled()
  })

  it('merges at the full head commit after the user allows this merge of this request', async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({ driver: withHead })

    const result = await run('pull_request_merge', { number: 7, expectedHeadCommit: 'abc1234' })

    expect(parsed(result)).toMatchObject({ merged: true, method: 'squash', headCommit: HEAD })
    expect(scopeOf(authorize)).toEqual([
      expect.objectContaining({
        requesterId: 'openwaggle:pull-requests',
        resource: 'merge:github.com/acme/app#7',
      }),
    ])
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })
  })

  it('tells the agent to read again when the host says the head moved', async () => {
    const { run } = pullRequestToolsHarness({
      driver: {
        ...withHead,
        runAction: async () => ({ ok: false, code: 'head-moved', message: 'The head moved.' }),
      },
    })

    const result = await run('pull_request_merge', { number: 7, expectedHeadCommit: HEAD })

    expect(result).toMatchObject({ isError: true })
    expect(result.text).toBe(
      'The head moved. Read the request again with pull_request_read before you try again.',
    )
  })

  it('says it was not authorized when the user declines', async () => {
    const { run, driver } = pullRequestToolsHarness({ driver: withHead, approved: false })

    const result = await run('pull_request_merge', { number: 7, expectedHeadCommit: HEAD })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('Not authorized')
    expect(driver.runAction).not.toHaveBeenCalled()
  })

  it('refuses without an approver unless the Session is YOLO', async () => {
    const asks = pullRequestToolsHarness({ driver: withHead, hasUI: false })
    const yolo = pullRequestToolsHarness({ driver: withHead, hasUI: false, mode: 'yolo' })

    const refused = await asks.run('pull_request_merge', { number: 7, expectedHeadCommit: HEAD })
    expect(refused.text).toContain('Not authorized')
    expect(asks.driver.runAction).not.toHaveBeenCalled()

    const merged = await yolo.run('pull_request_merge', { number: 7, expectedHeadCommit: HEAD })
    expect(parsed(merged)).toMatchObject({ merged: true })
  })
})

describe('pull_request_create', () => {
  it('opens a request for the pushed branch and links it to the Session', async () => {
    const create = vi.fn(async () => ok(detail()))
    const { run, backend } = pullRequestToolsHarness({
      driver: { create },
      capabilities: { create: true, draftRequests: true },
    })

    const result = await run('pull_request_create', { title: 'Fix', draft: true })

    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ headRef: 'fix', title: 'Fix', draft: true }),
    )
    expect(backend.linkCreated).toHaveBeenCalledWith({
      sessionId: 'session-1',
      url: 'https://github.com/acme/app/pull/7',
      title: 'Fix',
    })
    expect(parsed(result)).toMatchObject({ created: { number: 7 }, linkedToSession: true })
  })
})

describe('pull_request_update', () => {
  it('refuses what the provider cannot do before asking the user', async () => {
    const { run, authorize } = pullRequestToolsHarness()

    const result = await run('pull_request_update', { number: 7, addLabels: ['bug'] })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('OpenWaggle cannot set labels on github.com')
    expect(authorize).not.toHaveBeenCalled()
  })

  it('asks once for the edits and once more for closing', async () => {
    const update = vi.fn(async () => ok(null))
    const { run, authorize, driver } = pullRequestToolsHarness({
      driver: { update },
      capabilities: { edit: true, actions: ['merge', 'close'] },
    })

    const result = await run('pull_request_update', { number: 7, title: 'Better', state: 'closed' })

    expect(parsed(result)).toMatchObject({ applied: ['fields', 'state'] })
    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual([
      'edit:github.com/acme/app#7',
      'close:github.com/acme/app#7',
    ])
    expect(update).toHaveBeenCalledWith(expect.anything(), { title: 'Better' })
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), { action: 'close' })
  })
})

describe('pull_request_respond and pull_request_review', () => {
  it('keys an approval apart from a comment on the same request', async () => {
    const submitReview = vi.fn(async () => ok(null))
    const { run, authorize } = pullRequestToolsHarness({
      driver: { submitReview },
      capabilities: { reviewVerdicts: ['approve', 'comment'] },
    })

    await run('pull_request_respond', { number: 7, action: 'comment', body: 'Thanks' })
    await run('pull_request_review', { number: 7, verdict: 'approve' })

    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual([
      'comment:github.com/acme/app#7',
      'approve:github.com/acme/app#7',
    ])
    expect(submitReview).toHaveBeenCalledWith(expect.anything(), {
      verdict: 'approve',
      body: '',
      comments: [],
    })
  })

  it('needs the head commit for line comments', async () => {
    const { run, authorize } = pullRequestToolsHarness({
      capabilities: { reviewVerdicts: ['comment'], lineComments: true },
    })

    const result = await run('pull_request_review', {
      number: 7,
      verdict: 'comment',
      comments: [{ path: 'a.ts', line: 3, body: 'Typo' }],
    })

    expect(result.isError).toBe(true)
    expect(result.text).toContain('expectedHeadCommit')
    expect(authorize).not.toHaveBeenCalled()
  })
})
