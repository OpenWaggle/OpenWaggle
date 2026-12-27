import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { HostUiChangeRequestPageChannel } from '@shared/types/host-ui-revision-41'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it, vi } from 'vitest'
import type { PullRequestToolBackend } from '../../adapters/pi/pull-request-tools/pull-request-tool-context'
import type { ChangeRequestReviewDraftRepository } from '../../ports/change-request-review-draft-repository'
import { pageBackend } from '../../services/source-control/__tests__/change-request-page-fixtures'
import {
  detail,
  fakeDriver,
  ok,
} from '../../services/source-control/__tests__/change-request-service-fixtures'
import { runChangeRequestPageChannel } from '../change-request-page-channels'
import { useDraftDatabase, withDraftDatabase } from './change-request-review-drafts.test-support'

/*
 * A review the page submits is pinned to the head the person saw. A line comment the draft holds
 * for another commit has lines from that commit's diff, so the Host refuses a review that sends
 * one (#743 carried over to #702 pull request 5); the window's filter is not the only guard.
 */

vi.mock('../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}))

vi.mock('../../services/source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => ({
    read: async () => ({ sourceControlDetectedHostProviders: {}, sourceControlHostProviders: {} }),
  }),
}))

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const HEAD = 'a'.repeat(40)
const EARLIER = 'c'.repeat(40)
const LINE = { path: 'src/a.ts', line: 3, side: 'right', body: 'Why?' } as const
const REVIEW = {
  action: 'submit-review',
  verdict: 'comment',
  body: '',
  comments: [LINE],
  expectedHeadCommit: HEAD,
} as const

function tools() {
  const submitReview = vi.fn(async () => ok(null))
  const driver = fakeDriver(
    { detail: vi.fn(async () => ok(detail({ headCommit: HEAD }))), submitReview },
    { lineComments: true, reviewVerdicts: ['comment', 'approve'] },
  )
  const { backend } = pageBackend([driver])
  const tool = fromPartial<PullRequestToolBackend>({
    service: backend.service,
    access: backend.access,
  })
  return { tool, submitReview }
}

function run(
  channel: HostUiChangeRequestPageChannel,
  args: readonly unknown[],
  backend = tools().tool,
) {
  const effect = runChangeRequestPageChannel(channel, args, backend)
  return Effect.exit(
    fromAny<
      Effect.Effect<unknown, unknown, ChangeRequestReviewDraftRepository | SqlClient.SqlClient>,
      typeof effect
    >(effect),
  )
}

/** Drafts the line comment on each of `heads`, then submits the review in both phases. */
function submitAfterDrafting(heads: readonly string[]) {
  const { tool, submitReview } = tools()
  return withDraftDatabase(
    Effect.gen(function* () {
      for (const headCommit of heads) {
        yield* run('change-requests:review-draft', [
          TARGET,
          { op: 'save-comment', comment: { ...LINE, headCommit }, headCommit },
        ])
      }
      const candidate = yield* run('change-requests:write-candidate', [TARGET, REVIEW], tool)
      const applied = yield* run('change-requests:write-confirmed', [TARGET, REVIEW], tool)
      return { candidate, applied, submitReview }
    }),
  )
}

describe('submitting a review from the Pull requests page', () => {
  useDraftDatabase()

  it('refuses a line comment the draft holds for another commit, and sends nothing', async () => {
    const { candidate, applied, submitReview } = await submitAfterDrafting([EARLIER])
    const refused = {
      _tag: 'Success',
      value: {
        status: 'refused',
        code: 'rejected',
        message:
          'OpenWaggle did not submit this review: one line comment was written on another commit, and the lines may not match this one. Write them again on this commit or delete them, then submit.',
      },
    }

    expect(candidate).toMatchObject(refused)
    expect(applied).toMatchObject(refused)
    expect(submitReview).not.toHaveBeenCalled()
  })

  it('sends a line comment written on the pinned head, even when another commit has the same one', async () => {
    const { applied, submitReview } = await submitAfterDrafting([EARLIER, HEAD])

    expect(applied).toMatchObject({ _tag: 'Success', value: { status: 'done' } })
    expect(submitReview).toHaveBeenCalledTimes(1)
  })
})
