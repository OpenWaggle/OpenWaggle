import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  useDraftDatabase,
  withDraftDatabase,
} from '../../../../application/__tests__/change-request-review-drafts.test-support'
import type { PullRequestToolBackend } from '../pull-request-tool-context'
import { runChangeRequestPageChannel } from '../pull-request-tools-page-channels'

/*
 * The page's channels with their stores bound in the pull request tools' module (#743):
 * change-request-linked-sessions.ts and change-request-review-draft-operation.ts read the
 * database through adapters they imported; the Host's runtime now provides only the database.
 */

function onDatabaseOnly(channel: 'change-requests:linked-sessions', args: readonly unknown[]) {
  const effect = runChangeRequestPageChannel(channel, args, fromPartial<PullRequestToolBackend>({}))
  return withDraftDatabase(
    Effect.exit(
      fromAny<Effect.Effect<unknown, unknown, SqlClient.SqlClient>, typeof effect>(effect),
    ),
  )
}

describe("the page's channels in the pull request tools' module", () => {
  useDraftDatabase()

  it('read the linked Sessions with only the database provided', async () => {
    const answer = await onDatabaseOnly('change-requests:linked-sessions', [
      ['github:github.com/o/r#1'],
    ])

    expect(answer).toMatchObject({
      _tag: 'Success',
      value: { requests: [{ key: 'github:github.com/o/r#1', sessions: [] }] },
    })
  })
})
