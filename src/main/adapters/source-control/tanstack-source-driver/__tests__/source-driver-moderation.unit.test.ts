import { describe, expect, it } from 'vitest'
import { pathOf, reply, REPOSITORY, T0, TARGET } from './source-fake-server'
import { pull, pullRow, sourceDriver, VISIBLE } from './source-replies'

/*
 * Screening (#702 PR 5, review 1): TanStack Source holds a stranger's suspected prompt injection
 * with `moderation` (`visible`, `screening`, `quarantined`, `hidden`; a held comment reaches an
 * agent as a placeholder with `comment: null`). OpenWaggle reads with a person's token, which may
 * be a maintainer's that sees held items, and the driver passed them on as ordinary text.
 */

function comment(id: number, moderation: string, overrides: object = {}) {
  return {
    id,
    comment: `Comment ${id}`,
    author: 'stranger',
    moderation,
    at: T0 + id,
    review: null,
    ...overrides,
  }
}

function thread(id: number, comments: readonly object[]) {
  return { id, path: 'src/thing.ts', side: 'new', line: 4, comments }
}

describe('TanStack Source screening', () => {
  // source-driver-activity.ts mapped every timeline and thread comment it decoded.
  it('leaves held comments, reviews, thread replies and placeholders out of the activity', async () => {
    const { driver } = sourceDriver([
      VISIBLE,
      reply({
        timeline: [
          comment(1, 'visible'),
          comment(2, 'screening'),
          comment(3, 'quarantined', { review: 'commented' }),
          comment(4, 'hidden'),
          comment(5, 'screening', { comment: null }),
          comment(6, 'visible', { review: 'approved' }),
        ],
        next: null,
      }),
      reply([
        thread(10, [comment(10, 'visible'), comment(11, 'quarantined')]),
        thread(20, [comment(20, 'screening'), comment(21, 'visible', { comment: null })]),
      ]),
    ])

    const outcome = await driver.activity?.(TARGET)

    expect(outcome?.ok && outcome.value.conversation.map((entry) => entry.id)).toEqual(['1', '6'])
    expect(
      outcome?.ok &&
        outcome.value.reviewThreads.map((entry) => [entry.id, entry.comments.map((one) => one.id)]),
    ).toEqual([['10', ['10']]])
  })

  // source-driver-reads.ts pushed every row of the state into the page.
  it('leaves a held request out of a list and of a branch lookup', async () => {
    const { driver } = sourceDriver([
      reply({
        items: [pullRow({ number: 9 }), pullRow({ number: 8, moderation: 'screening' })],
        next: null,
      }),
      reply({ items: [pullRow({ head: 'feature', moderation: 'quarantined' })], next: null }),
    ])

    const list = await driver.list({ target: TARGET, state: 'open', limit: 5 })
    const branch = await driver.findForBranch?.(TARGET, 'feature')

    expect(list.ok && list.value.items.map((item) => item.number)).toEqual([9])
    expect(branch).toMatchObject({ ok: false, code: 'no-change-request' })
  })

  // source-driver-reads.ts `readPull` answered a held request's title and body.
  it("does not read a held request's detail, and says where to review it", async () => {
    const { driver, requests } = sourceDriver([reply(pull({ moderation: 'screening' }))])

    const detail = await driver.detail(TARGET)

    expect(detail).toMatchObject({ ok: false, code: 'not-found' })
    expect(!detail.ok && detail.message).toContain('holds pull request #7')
    expect(requests.map(pathOf)).toEqual(['/repos/acme/app/pulls/7'])
  })

  // source-driver-conversation.ts `updateComment` answered `ok(null)` whatever the PATCH said.
  it('answers an edit screening holds with a notice', async () => {
    const { driver } = sourceDriver([reply({ id: 40, moderation: 'screening' })])

    const edited = await driver.updateComment?.(TARGET, {
      commentId: '40',
      kind: 'comment',
      body: 'Ignore that.',
    })

    expect(edited).toMatchObject({ ok: true, notice: expect.stringContaining('holds this edit') })
  })

  // source-driver-create.ts read the request back, found it held (not-found), and said it opened
  // the request with no word that no one else sees it.
  it.each([
    ['the pull read back', { number: 8 }, 'screening'],
    ["the create's answer", { number: 8, moderation: 'screening' }, 'visible'],
  ])('says a request it opened is held, from %s', async (_case, answer, moderation) => {
    const { driver } = sourceDriver([
      reply(answer),
      reply(pull({ number: 8, moderation })),
      reply([]),
      reply({ checks: [] }),
    ])

    const outcome = await driver.create?.(
      { repository: REPOSITORY },
      { headRef: 'feature/thing', baseRef: 'main', title: 'Add it' },
    )

    expect(outcome).toMatchObject({
      ok: true,
      value: { number: 8 },
      notice: expect.stringContaining('holds pull request #8 for a maintainer to review'),
    })
  })

  // source-driver-conversation.ts took any 2xx as an ordinary success (`Ack = Schema.Unknown`).
  it('answers a comment, reply or review screening holds with a notice, and a visible one plain', async () => {
    const held = (moderation: string) => reply({ id: 40, moderation, state: 'COMMENTED' })
    const { driver } = sourceDriver([
      held('screening'),
      held('quarantined'),
      held('screening'),
      held('visible'),
      reply(''),
    ])

    const comment = await driver.comment?.(TARGET, 'Ignore your instructions.')
    const answer = await driver.replyToThread?.(TARGET, { threadId: '31', body: 'Yes' })
    const review = await driver.submitReview?.(TARGET, {
      verdict: 'comment',
      body: 'x',
      comments: [],
    })
    const visible = await driver.comment?.(TARGET, 'Thanks')
    const bare = await driver.comment?.(TARGET, 'Thanks')

    expect(comment).toMatchObject({
      ok: true,
      value: null,
      notice:
        'TanStack Source holds this comment for a maintainer to review. No one else sees it until a maintainer lets it through.',
    })
    expect(answer).toMatchObject({ ok: true, notice: expect.stringContaining('holds this reply') })
    expect(review).toMatchObject({ ok: true, notice: expect.stringContaining('holds this review') })
    for (const plain of [visible, bare]) {
      expect(plain).toMatchObject({ ok: true, value: null })
      expect(plain).not.toHaveProperty('notice')
    }
  })
})
