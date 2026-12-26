import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestWrite } from '@shared/types/change-request-write'
import type { ChangeRequestDriver } from '../../../ports/change-request-driver'
import { describe, expect, it, vi } from 'vitest'
import {
  listChangeRequestsFromWindow,
  writeChangeRequestFromWindow,
} from '../change-request-page-api'
import { pageBackend, row } from './change-request-page-fixtures'
import { detail, fakeDriver, ok } from './change-request-service-fixtures'

/*
 * The Host's head-moved sentences (#743, pr4-wording.md): change-request-page-writes.ts answered a
 * merge with mergeRefusal's or the driver's words, and auto-merge with the review's.
 */

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const HEAD = 'abc1234'
const MOVED = 'def5678'
const NOT_MERGED =
  'New commits arrived, so this was not merged. Look at them in Commits or Code, then merge again.'
const NOT_TURNED_ON =
  'New commits arrived, so auto-merge was not turned on. Look at them in Commits or Code, then try again.'

function backendWith(runAction?: ChangeRequestDriver['runAction']) {
  const driver = fakeDriver(
    {
      detail: vi.fn(async () => ok(detail({ headCommit: HEAD }))),
      runAction: runAction ?? vi.fn(async () => ok(null)),
      submitReview: vi.fn(async () => ok(null)),
    },
    { actions: ['merge', 'enable-auto-merge'], reviewVerdicts: ['comment'] },
  )
  return pageBackend([driver]).backend
}

async function answer(
  write: ChangeRequestWrite,
  phase: 'candidate' | 'apply',
  backend = backendWith(),
) {
  const result = await writeChangeRequestFromWindow(TARGET, write, phase, backend)
  return result.ok ? result.value : result
}

describe('the page says new commits stopped a pinned write', () => {
  it('in its own words for a merge and for auto-merge, whichever check saw them', async () => {
    const refusal: ChangeRequestFailure = {
      ok: false,
      code: 'head-moved',
      message: "The pull request's head moved from abc1234 to def5678 since it was read.",
    }
    const hostRefused: ChangeRequestDriver['runAction'] = async () => refusal
    const merge: ChangeRequestWrite = {
      action: 'merge',
      method: 'squash',
      expectedHeadCommit: MOVED,
    }
    const autoMerge: ChangeRequestWrite = {
      action: 'enable-auto-merge',
      method: 'squash',
      expectedHeadCommit: MOVED,
    }
    const backend = backendWith(hostRefused)

    await expect(answer(merge, 'candidate')).resolves.toMatchObject({ message: NOT_MERGED })
    await expect(answer(autoMerge, 'candidate')).resolves.toMatchObject({ message: NOT_TURNED_ON })
    await answer({ ...merge, expectedHeadCommit: HEAD }, 'candidate', backend)
    await expect(answer({ ...merge, expectedHeadCommit: HEAD }, 'apply', backend)).resolves.toEqual(
      {
        status: 'head-moved',
        headCommit: null,
        message: NOT_MERGED,
      },
    )
  })

  it('and keeps the review its own sentence', async () => {
    const review: ChangeRequestWrite = {
      action: 'submit-review',
      verdict: 'comment',
      body: '',
      comments: [],
      expectedHeadCommit: MOVED,
    }

    await expect(answer(review, 'candidate')).resolves.toMatchObject({
      status: 'head-moved',
      message: 'New commits were pushed since you read this request. Load them, then try again.',
    })
  })
})

describe('a GitLab host on the Pull requests page', () => {
  // change-request-page-project-list.ts gave each view its own sentence, none of them GitLab's.
  it('says once, for every view, that its merge requests are not listed yet', async () => {
    const lab = {
      provider: 'gitlab' as const,
      host: 'gitlab.com',
      owner: 'team',
      repository: 'tool',
    }
    // The glab CLI's summaries name no author.
    const gitlab = fakeDriver({
      id: 'gitlab',
      viewer: vi.fn(async () => ok({ login: 'mona' })),
      list: vi.fn(async () => ok({ items: [row(5, lab, { author: null })], nextCursor: null })),
    })
    const { backend } = pageBackend([gitlab], {
      hosts: [{ provider: 'gitlab', host: 'gitlab.com' }],
      projects: [{ projectPath: '/work/tool', repository: lab }],
    })

    const answers = await Promise.all(
      (['mine', 'review-requested', 'involved'] as const).map((view) =>
        listChangeRequestsFromWindow({ view, state: 'open', filters: {} }, backend),
      ),
    )

    expect(
      answers.map((answer) =>
        answer.ok && answer.value.hosts[0]?.outcome.ok === false
          ? answer.value.hosts[0].outcome.message
          : answer,
      ),
    ).toEqual(
      Array.from(
        { length: 3 },
        () =>
          "OpenWaggle does not list merge requests from gitlab.com yet. Open one from a session's Summary.",
      ),
    )
  })
})
