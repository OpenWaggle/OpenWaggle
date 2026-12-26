import { describe, expect, it, vi } from 'vitest'
import {
  detail,
  ok,
} from '../../../../services/source-control/__tests__/change-request-service-fixtures'
import {
  GITHUB_REPOSITORY,
  messagesOf,
  parsed,
  pullRequestToolsHarness,
  scopeOf,
} from './pull-request-tools.test-harness'

const HEAD = 'abc1234def5678'
const withHead = { detail: async () => ok(detail({ headCommit: HEAD })) }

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

  // The resource names the full head: a lasting approval once let a merge at a later head pass.
  it('merges at the full head commit after the user allows this merge of this head', async () => {
    const { run, authorize, driver } = pullRequestToolsHarness({ driver: withHead })

    const result = await run('pull_request_merge', { number: 7, expectedHeadCommit: 'abc1234' })

    expect(parsed(result)).toMatchObject({ merged: true, method: 'squash', headCommit: HEAD })
    expect(scopeOf(authorize)).toEqual([
      expect.objectContaining({
        requesterId: 'openwaggle:pull-requests',
        resource: `merge:github.com/acme/app#7@${HEAD}`,
      }),
    ])
    expect(messagesOf(authorize)).toEqual([
      'The agent wants to merge acme/app#7 (squash) at abc1234.',
    ])
    expect(driver.runAction).toHaveBeenCalledWith(expect.anything(), {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: HEAD,
    })
  })

  // Regression: seven spaces passed the schema, trimmed to "" and matched any head.
  it.each([
    ['pull_request_merge', { number: 7, expectedHeadCommit: '       ' }],
    [
      'pull_request_merge',
      { number: 7, action: 'enable-auto-merge', expectedHeadCommit: 'abc123z' },
    ],
    [
      'pull_request_review',
      {
        number: 7,
        verdict: 'comment',
        expectedHeadCommit: '        ',
        comments: [{ path: 'a.ts', line: 3, body: 'Typo' }],
      },
    ],
  ])(
    '%s refuses a head pin that is not 7 to 64 hex characters, before any read',
    async (name, params) => {
      const read = vi.fn(withHead.detail)
      const { run, authorize, backend } = pullRequestToolsHarness({
        driver: { detail: read },
        capabilities: { reviewVerdicts: ['comment'], lineComments: true },
      })

      const result = await run(name, params)

      expect(result.isError).toBe(true)
      expect(result.details).toMatchObject({ code: 'invalid-target' })
      expect(result.text).toContain('expectedHeadCommit must be 7 to 64 hex characters')
      expect(backend.openWorkingTree).not.toHaveBeenCalled()
      expect(read).not.toHaveBeenCalled()
      expect(authorize).not.toHaveBeenCalled()
    },
  )

  it('names the host of a request on another host when it asks', async () => {
    const enterprise = { ...GITHUB_REPOSITORY, host: 'acme.ghe.com' }
    const { run, authorize } = pullRequestToolsHarness({
      driver: withHead,
      resolveRemote: () => enterprise,
    })

    await run('pull_request_merge', {
      url: 'https://acme.ghe.com/acme/app/pull/7',
      expectedHeadCommit: HEAD,
    })

    expect(messagesOf(authorize)).toEqual([
      'The agent wants to merge acme.ghe.com/acme/app#7 (squash) at abc1234.',
    ])
    expect(scopeOf(authorize).map((key) => key?.resource)).toEqual([
      `merge:acme.ghe.com/acme/app#7@${HEAD}`,
    ])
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

  // Regression: the approval named only the fields, so the person allowed values they never saw.
  it('shows the person each new value it asks to set', async () => {
    const { run, authorize } = pullRequestToolsHarness({
      driver: {
        update: vi.fn(async () => ok(null)),
        setLabels: vi.fn(async () => ok(null)),
        labelCandidates: vi.fn(async () => ok({ candidates: [], truncated: false })),
      },
      capabilities: { edit: true, editBase: true, labels: true },
    })

    const result = await run('pull_request_update', {
      number: 7,
      title: 'Better',
      base: 'release',
      body: `${'b'.repeat(700)}TAIL`,
      addLabels: ['bug', 'p1'],
    })

    expect(result.isError).toBe(false)
    const [message] = messagesOf(authorize)
    expect(message).toContain(
      'change acme/app#7: set the title to "Better", set the base to release, replace the body with the text below; add labels bug, p1:',
    )
    expect(message).toContain(`${'b'.repeat(600)}...`)
    expect(message).not.toContain('TAIL')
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

  // Regression: the approval said only how many line comments a review held.
  it("shows each line comment's path, line and text, cut to one preview in total", async () => {
    const { run, authorize } = pullRequestToolsHarness({
      driver: { ...withHead, submitReview: vi.fn(async () => ok(null)) },
      capabilities: { reviewVerdicts: ['comment'], lineComments: true },
    })

    await run('pull_request_review', {
      number: 7,
      verdict: 'comment',
      body: 'Two notes.',
      expectedHeadCommit: HEAD,
      comments: [
        { path: 'src/a.ts', line: 3, body: 'Typo here' },
        { path: 'src/b.ts', startLine: 10, line: 12, body: `${'x'.repeat(600)}HIDDEN` },
      ],
    })

    const [message] = messagesOf(authorize)
    expect(message).toContain('review acme/app#7 with 2 line comments:')
    expect(message).toContain('Two notes.\n\nsrc/a.ts:3: Typo here\n\nsrc/b.ts:10-12: xxx')
    expect(message).not.toContain('HIDDEN')
  })

  // Regression: a provider sent null for a line comment's omitted side and startLine, and the
  // schema refused the whole review.
  it('accepts a line comment whose omitted fields arrive as null', async () => {
    const submitReview = vi.fn(async () => ok(null))
    const { run } = pullRequestToolsHarness({
      driver: { ...withHead, submitReview },
      capabilities: { reviewVerdicts: ['comment'], lineComments: true },
    })

    const result = await run('pull_request_review', {
      number: 7,
      verdict: 'comment',
      body: null,
      expectedHeadCommit: HEAD,
      comments: [{ path: 'a.ts', line: 3, side: null, startLine: null, body: 'Typo' }],
    })

    expect(result.isError).toBe(false)
    expect(submitReview).toHaveBeenCalledWith(expect.anything(), {
      verdict: 'comment',
      body: '',
      comments: [{ path: 'a.ts', line: 3, side: 'right', body: 'Typo' }],
      expectedHeadCommit: HEAD,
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
