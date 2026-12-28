import { describe, expect, it } from 'vitest'
import { isBotNotice } from '../watch-bot-notices'
import { commentFindings } from '../watch-comments'
import type { WatchState } from '../watch-model'
import type { WatchComment } from '../watch-observation'

/*
 * watch-bot-notices.ts, issue #702 story 51: before it, `commentFindings` quoted every bot comment,
 * so a CodeRabbit summary or a Vercel deployment table woke the Session for nothing. The bodies
 * follow the shapes T3 Code's watch tests record for these bots (`pullRequestWatch.test.ts`).
 */

function botComment(author: string, body: string, kind = 'comment') {
  const value: WatchComment = {
    id: `${author}-${kind}`,
    kind,
    author,
    body,
    createdAt: '2026-05-01T11:00:00Z',
    path: null,
    line: null,
    url: null,
    verdict: null,
  }
  return value
}

const SUMMARY = `<!-- This is an auto-generated comment: summarize by coderabbit.ai -->
<!-- walkthrough_start -->
## Walkthrough
The guide gains a section called Failed checks.
<!-- walkthrough_end -->
<!-- pre_merge_checks_walkthrough_start -->
| Title check | Passed | The title names the Failed checks section. |
<!-- pre_merge_checks_walkthrough_end -->`

const SUMMARY_WITH_FAILURES = SUMMARY.replace(
  '| Title check |',
  '<summary>❌ Failed checks (1 warning)</summary>\n| Docstring Coverage |',
)

const ACKNOWLEDGEMENT = `<!-- coderabbit-ai-generated:v1 -->

<!-- This is an auto-generated reply by CodeRabbit -->
<details>
<summary>✅ Actions performed</summary>
<dl>
<dd>
<br>

Full review triggered.

</dd>
</dl>
</details>`

const LIMIT = `<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->

> [!WARNING]
> ## Review limit reached
>
> Wait 12 minutes before asking for another review.`

const UPDATED =
  '<relative-time datetime="2026-05-01T11:00:00.000Z">May 1, 2026 11:00am UTC</relative-time>'

function vercelRow(status: string, actions = '') {
  return `| [app](https://vercel.com/acme/app) | ![${status}](https://vercel.com/static/status/icon.svg) [${status}](https://vercel.com/acme/app) | ${actions} | ${UPDATED} |`
}

function vercelTable(...rows: string[]) {
  return `[vc]: #metadata
The latest updates on your projects. Learn more about [Vercel for GitHub](https://vercel.link/github-learn-more).

| Project | Deployment | Actions | Updated |
| :--- | :----- | :------ | :------ |
${rows.join('\n')}`
}

const READY = vercelRow(
  'Ready',
  '[Preview](https://app-acme.vercel.app), [v0](https://v0.app/acme)',
)

describe('a bot notice a watch leaves out', () => {
  it.each([
    { rule: "CodeRabbit's summary", author: 'coderabbitai[bot]', body: SUMMARY },
    { rule: "CodeRabbit's acknowledgement", author: 'coderabbitai', body: ACKNOWLEDGEMENT },
    { rule: "CodeRabbit's review limit", author: 'coderabbitai[bot]', body: LIMIT },
    {
      rule: "Vercel's table of ready and skipped deployments",
      author: 'vercel[bot]',
      body: vercelTable(READY, vercelRow('Skipped')),
    },
  ])('leaves out $rule', ({ author, body }) => {
    expect(isBotNotice(botComment(author, body))).toBe(true)
  })

  it.each([
    // A failed pre-merge check asks for a change; a walkthrough that only mentions the words does not.
    {
      what: 'a summary with failed pre-merge checks',
      author: 'coderabbitai',
      body: SUMMARY_WITH_FAILURES,
    },
    {
      what: 'a review limit notice with failed pre-merge checks',
      author: 'coderabbitai',
      body: `${LIMIT}\n\n${SUMMARY_WITH_FAILURES}`,
    },
    {
      what: 'a CodeRabbit answer to a question',
      author: 'coderabbitai',
      body: ACKNOWLEDGEMENT.replace(
        'Full review triggered.',
        'The list is empty when the cache misses.',
      ),
    },
    { what: 'a failed deployment', author: 'vercel', body: vercelTable(READY, vercelRow('Error')) },
    {
      what: 'a Vercel table with a row it cannot read',
      author: 'vercel',
      body: vercelTable(READY.replace(UPDATED, 'Action required')),
    },
    { what: "a person's comment shaped like a notice", author: 'mona', body: SUMMARY },
  ])('reports $what', ({ author, body }) => {
    expect(isBotNotice(botComment(author, body))).toBe(false)
  })

  it.each(['review', 'review-comment'])('reports a bot %s, which asks for a change', (kind) => {
    expect(isBotNotice(botComment('coderabbitai[bot]', SUMMARY, kind))).toBe(false)
  })
})

describe('the comments a watch reports', () => {
  it('quotes a bot review beside the notices it leaves out', () => {
    const state: WatchState = {
      viewer: 'agent-bot',
      headCommit: 'aaaaaaa1',
      commentsRead: true,
      commentsAfter: '2026-05-01T10:00:00Z',
      commentIdsAtCursor: [],
      reportedFailures: [],
      passedHead: null,
      conflicted: false,
      updatedAt: null,
      checklessReads: 0,
    }
    const review = botComment('coderabbitai[bot]', 'Guard the empty list.', 'review-comment')
    const found = commentFindings(
      [
        botComment('coderabbitai[bot]', SUMMARY),
        botComment('vercel[bot]', vercelTable(READY)),
        review,
      ],
      'agent-bot',
      state,
    )
    expect(found.changes.map((change) => change.id)).toEqual([review.id])
    // The notices still move the cursor, so they are never read as new again.
    expect(found.commentIdsAtCursor).toHaveLength(3)
  })
})
