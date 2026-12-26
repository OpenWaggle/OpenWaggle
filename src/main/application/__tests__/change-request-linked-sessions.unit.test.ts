import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import { startChangeRequestWatch } from '../change-request-watch'
import { SqliteChangeRequestSessionWorkspacesLive } from '../../adapters/sqlite-change-request-session-workspaces'
import type { CheckoutBranchReader } from '../change-request-linked-session-branch'
import { listChangeRequestLinkedSessions } from '../change-request-linked-sessions'
import { linkChangeRequest, unlinkChangeRequest } from '../linked-change-requests'
import {
  CHECKOUT,
  runLinks,
  useLinkDatabase,
  WORKTREE,
} from './linked-change-requests.test-support'

/* The Sessions linking each of the Pull requests page's rows (issue #702 story 37). */

const KEY = 'github:github.com/o/r#12'

/** The read over the Host's database, as the pull request tools' module binds it. */
function linkedSessions(keys: readonly string[], readBranch?: CheckoutBranchReader) {
  return listChangeRequestLinkedSessions(keys, readBranch).pipe(
    Effect.provide(SqliteChangeRequestSessionWorkspacesLive),
  )
}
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
        return yield* linkedSessions([KEY, 'github:github.com/o/r#99', KEY])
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
          onRequestBranch: false,
        },
        {
          sessionId: 'other',
          title: 'other',
          projectPath: null,
          watching: false,
          archived: true,
          onRequestBranch: false,
        },
      ]),
    )
    expect(answer.requests[0]?.sessions).toHaveLength(2)
    expect(answer.requests[1]).toEqual({ key: 'github:github.com/o/r#99', sessions: [] })
  })

  it('answers no request for no key without asking the database', async () => {
    await expect(runLinks(linkedSessions([]))).resolves.toEqual({ requests: [] })
  })

  describe("whether each Session is on the request's head branch (story 33)", () => {
    /** The branch each folder has checked out, and the folders Git was asked about. */
    function branches(byFolder: Record<string, string>) {
      const asked: string[] = []
      const read = async (folder: string) => {
        asked.push(folder)
        return byFolder[folder] ?? null
      }
      return { asked, read }
    }

    function onBranch(answer: Awaited<ReturnType<typeof readLinked>>) {
      return Object.fromEntries(
        (answer.requests[0]?.sessions ?? []).map((session) => [
          session.sessionId,
          session.onRequestBranch,
        ]),
      )
    }

    function readLinked(read: (folder: string) => Promise<string | null>) {
      return runLinks(linkedSessions([KEY], read))
    }

    it('answers true for a Work on this worktree on the head and false for another branch', async () => {
      const git = branches({ [WORKTREE]: 'feature', [CHECKOUT]: 'main', '/fork': 'pr-12-feature' })
      await runLinks(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          // `fork` has no Workspace: its project's checkout is the one read.
          yield* sql`UPDATE sessions SET project_path = ${'/fork'} WHERE id = ${'fork'}`
          // Work on this links with the head it read, so the answer needs no later snapshot.
          yield* linkChangeRequest(SessionId('worker'), { url: URL }, 'person', {
            headRef: 'feature',
          })
          yield* linkChangeRequest(SessionId('local'), { url: URL }, 'composer', {
            headRef: 'feature',
          })
          yield* linkChangeRequest(SessionId('fork'), { url: URL }, 'composer', {
            headRef: 'feature',
          })
        }),
      )

      expect(onBranch(await readLinked(git.read))).toEqual({
        worker: true,
        local: false,
        fork: true,
      })
      expect(git.asked.toSorted()).toEqual([CHECKOUT, '/fork', WORKTREE].toSorted())
    })

    it('reads no Git for an unknown head or a worktree not born yet', async () => {
      const git = branches({ [WORKTREE]: 'feature', [CHECKOUT]: 'feature' })
      await runLinks(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`UPDATE workspace_resources SET lifecycle_state = ${'pending'}
            WHERE id = ${'worktree'}`
          yield* linkChangeRequest(SessionId('worker'), { url: URL }, 'person', {
            headRef: 'feature',
          })
          yield* linkChangeRequest(SessionId('local'), { url: URL }, 'composer')
        }),
      )

      expect(onBranch(await readLinked(git.read))).toEqual({ worker: false, local: false })
      expect(git.asked).toEqual([])
    })
  })
})
