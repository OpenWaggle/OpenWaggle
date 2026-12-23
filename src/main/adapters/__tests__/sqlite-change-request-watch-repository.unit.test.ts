import { RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  insertRun,
  REQUEST_URL,
  runLinks,
  useLinkDatabase,
} from '../../application/__tests__/linked-change-requests.test-support'
import { WATCH_POLL_MS } from '../../domain/change-request-watch/watch-progress'
import { ChangeRequestWatchRepository } from '../../ports/change-request-watch-repository'
import { loadRunExecutionProfile } from '../session-control-run-executor-profile'

const DESKTOP_CALLER = 'gui:local-user'

describe('The working Change request watches', () => {
  useLinkDatabase()

  // Regression: past 200 working watches, ordering by request key left the later keys unread.
  it('lists the watches due first when more have work than one pass takes', async () => {
    const now = Date.now()
    const listed = await runLinks(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const watch = (number: number, nextReadAt: number, pendingJson: string | null) =>
          Effect.gen(function* () {
            const key = `github:github.com/o/r#${number}`
            yield* sql`
              INSERT INTO session_change_request_links (
                session_id, request_key, provider, host, owner, repository, number, url, source,
                linked_at
              ) VALUES (${'other'}, ${key}, ${'github'}, ${'github.com'}, ${'o'}, ${'r'},
                ${number}, ${`https://github.com/o/r/pull/${number}`}, ${'person'}, 1)
            `
            yield* sql`
              INSERT INTO session_change_request_watches (
                session_id, request_key, until_condition, started_by, started_at, pending_json,
                next_read_at, updated_at
              ) VALUES (${'other'}, ${key}, ${'closed'}, ${'person'}, 1, ${pendingJson},
                ${nextReadAt}, 1)
            `
          })
        for (let number = 100; number < 300; number += 1) yield* watch(number, now - 1, null)
        yield* watch(998, 0, null)
        yield* watch(999, now + WATCH_POLL_MS, '{"changes":[],"omittedComments":0}')
        const repository = yield* ChangeRequestWatchRepository
        return yield* repository.listWorking(now)
      }),
    )

    expect(listed).toHaveLength(200)
    expect(listed.slice(0, 2).map((watch) => watch.identity.number)).toEqual([999, 998])
  })
})

describe("A Change request watch wake's record", () => {
  useLinkDatabase()

  const KEY = 'change-request-watch:worker:wake'

  /** A wake begun for Session `worker`'s watch, sent as the desktop user. */
  const begunWake = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      INSERT INTO session_execution_profiles (
        session_id, profile_json, authority_origin_caller_id, authorization_ceiling, created_at,
        updated_at
      ) VALUES (${'worker'}, ${JSON.stringify({ modelId: 'openai/gpt-5.5', thinkingLevel: 'high' })},
        ${DESKTOP_CALLER}, ${'yolo'}, 1, 1)
    `
    yield* sql`
      INSERT INTO change_request_watch_wakes (idempotency_key, session_id, origin_json, created_at)
      VALUES (${KEY}, ${'worker'}, ${JSON.stringify({ url: REQUEST_URL, number: 7, title: 'Fix' })}, 1)
    `
  })

  const readBack = (runId: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repository = yield* ChangeRequestWatchRepository
      const profile = yield* loadRunExecutionProfile(sql, {
        sessionId: SessionId('worker'),
        runId: RunId(runId),
      })
      const started = yield* repository.wakeStarted({
        sessionId: SessionId('worker'),
        idempotencyKey: KEY,
      })
      return { origin: 'changeRequestWatch' in profile, started }
    })

  // Regression: idempotency is scoped by caller, so another caller that learned the key could
  // start a Run the Host recorded as the watch's.
  it.each([
    ['the caller the wake was sent as', DESKTOP_CALLER, DESKTOP_CALLER, true],
    ['another caller', DESKTOP_CALLER, 'cli:stranger', false],
    ['a wake with no caller recorded', null, DESKTOP_CALLER, false],
  ] as const)(
    'matches a Run started by %s only when the callers agree',
    async (_, recorded, runCaller, matches) => {
      const result = await runLinks(
        Effect.gen(function* () {
          yield* begunWake
          if (recorded !== null) {
            const repository = yield* ChangeRequestWatchRepository
            yield* repository.recordWakeCaller({ idempotencyKey: KEY, callerId: recorded })
          }
          yield* insertRun('worker', 'run-wake', KEY, runCaller)
          return yield* readBack('run-wake')
        }),
      )

      expect(result).toEqual({ origin: matches, started: matches })
    },
  )
})
