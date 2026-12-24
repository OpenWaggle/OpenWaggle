import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import { startChangeRequestWatch } from '../change-request-watch'
import { listChangeRequestLinkedSessions } from '../change-request-linked-sessions'
import { linkChangeRequest, unlinkChangeRequest } from '../linked-change-requests'
import { runLinks, useLinkDatabase } from './linked-change-requests.test-support'

/* The Sessions linking each of the Pull requests page's rows (issue #702 story 37). */

const KEY = 'github:github.com/o/r#12'
const URL = 'https://github.com/o/r/pull/12'

describe('the Sessions linking a list of requests', () => {
  useLinkDatabase()

  it('names each linking Session with its title, project, watch and archive', async () => {
    const answer = await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE sessions SET project_path = ${'/project'}, title = ${'Fix the thing'}
          WHERE id = ${'worker'}`
        yield* sql`UPDATE sessions SET archived = 1 WHERE id = ${'other'}`
        yield* linkChangeRequest(SessionId('worker'), { url: URL }, 'composer')
        yield* linkChangeRequest(SessionId('other'), { url: URL }, 'composer')
        yield* linkChangeRequest(SessionId('local'), { url: URL }, 'composer')
        yield* unlinkChangeRequest(SessionId('local'), { url: URL })
        yield* startChangeRequestWatch(
          SessionId('worker'),
          { url: URL },
          {
            until: 'checks',
            startedBy: 'person',
          },
        )
        return yield* listChangeRequestLinkedSessions([KEY, 'github:github.com/o/r#99', KEY])
      }),
    )

    expect(answer.requests).toHaveLength(2)
    expect(answer.requests[0]?.key).toBe(KEY)
    expect(answer.requests[0]?.sessions).toEqual(
      expect.arrayContaining([
        {
          sessionId: 'worker',
          title: 'Fix the thing',
          projectPath: '/project',
          watching: true,
          archived: false,
        },
        { sessionId: 'other', title: 'other', projectPath: null, watching: false, archived: true },
      ]),
    )
    expect(answer.requests[0]?.sessions).toHaveLength(2)
    expect(answer.requests[1]).toEqual({ key: 'github:github.com/o/r#99', sessions: [] })
  })

  it('answers no request for no key without asking the database', async () => {
    await expect(runLinks(listChangeRequestLinkedSessions([]))).resolves.toEqual({ requests: [] })
  })
})
