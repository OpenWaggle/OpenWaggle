import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { HostUiChangeRequestPageChannel } from '@shared/types/host-ui-revision-40'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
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

/* The Pull requests page's channels as the pull request tools' module runs them (ADR 0108). */

const warn = vi.hoisted(() => vi.fn())

vi.mock('../../logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn, info: vi.fn(), debug: vi.fn() }),
}))

vi.mock('../../services/source-control/source-control-runtime', () => ({
  sourceControlSettingsAccess: () => ({
    read: async () => ({ sourceControlDetectedHostProviders: {}, sourceControlHostProviders: {} }),
  }),
}))

const TARGET = { url: 'https://github.com/acme/app/pull/7' }
const HEAD = 'a'.repeat(40)
const LONG_URL = `https://github.com/acme/app/pull/7?${'x'.repeat(2048)}`
const MOVED = 'b'.repeat(40)
const REVIEW = {
  action: 'submit-review',
  verdict: 'comment',
  body: 'Looks good',
  comments: [],
  expectedHeadCommit: HEAD,
} as const

function tools() {
  const driver = fakeDriver(
    {
      detail: vi.fn(async () => ok(detail({ headCommit: HEAD }))),
      submitReview: vi.fn(async () => ok(null)),
    },
    { lineComments: true, reviewVerdicts: ['comment', 'approve'] },
  )
  const { backend } = pageBackend([driver])
  return fromPartial<PullRequestToolBackend>({ service: backend.service, access: backend.access })
}

/** Runs one channel over the draft database; the module's channels need its tables only here. */
function run(channel: HostUiChangeRequestPageChannel, args: readonly unknown[], backend = tools()) {
  const effect = runChangeRequestPageChannel(channel, args, backend)
  return Effect.exit(
    fromAny<
      Effect.Effect<unknown, unknown, ChangeRequestReviewDraftRepository | SqlClient.SqlClient>,
      typeof effect
    >(effect),
  )
}

function draftAfter(write: unknown) {
  const backend = tools()
  return withDraftDatabase(
    Effect.gen(function* () {
      yield* run('change-requests:review-draft', [
        TARGET,
        { op: 'set-body', body: 'Looks good', headCommit: HEAD },
      ])
      const written = yield* run('change-requests:write-confirmed', [TARGET, write], backend)
      const draft = yield* run('change-requests:review-draft', [
        TARGET,
        { op: 'read', headCommit: HEAD },
      ])
      return { written, draft }
    }),
  )
}

describe("the Pull requests page's channels", () => {
  useDraftDatabase()

  it('clears the review draft once its review is submitted', async () => {
    const { written, draft } = await draftAfter(REVIEW)

    expect(written).toMatchObject({ _tag: 'Success', value: { status: 'done' } })
    expect(draft).toMatchObject({ _tag: 'Success', value: { status: 'saved', draft: null } })
  })

  // change-request-page-channels.ts:74 swallowed a failed clear with Effect.catch and no log.
  it('logs a submitted review it could not take out of the draft, and answers done', async () => {
    const written = await withDraftDatabase(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`DROP TABLE change_request_review_draft_comments`
        yield* sql`DROP TABLE change_request_review_drafts`
        return yield* run('change-requests:write-confirmed', [TARGET, REVIEW])
      }),
    )

    expect(written).toMatchObject({ _tag: 'Success', value: { status: 'done' } })
    expect(warn).toHaveBeenCalledWith('A submitted review stayed in its draft', {
      url: TARGET.url,
      operation: 'read-review-draft',
      cause: expect.any(String),
    })
  })

  it('keeps the draft when the review was not submitted', async () => {
    const { written, draft } = await draftAfter({ ...REVIEW, expectedHeadCommit: MOVED })

    expect(written).toMatchObject({ _tag: 'Success', value: { status: 'head-moved' } })
    expect(draft).toMatchObject({
      _tag: 'Success',
      value: { status: 'saved', draft: { body: 'Looks good' } },
    })
  })

  it("refuses a window's arguments it cannot decode, as the Host refuses any", async () => {
    const answers = await withDraftDatabase(
      Effect.all([
        run('change-requests:review-draft', [TARGET]),
        run('change-requests:review-draft', [TARGET, { op: 'unknown' }]),
        run('change-requests:linked-sessions', [['k'.repeat(600)]]),
        run('change-requests:work-on', [{ url: 42 }]),
        // linked-change-request.ts bounded a request's address at no length.
        run('change-requests:write-candidate', [{ url: LONG_URL }, { action: 'close' }]),
      ]),
    )

    expect(answers.map((answer) => answer._tag)).toEqual([
      'Failure',
      'Failure',
      'Failure',
      'Failure',
      'Failure',
    ])
  })
})
