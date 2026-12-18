import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionQuery, SessionQueryOutcome } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { refreshSessionTranscriptTerms } from '../../services/session-transcript-term-projection'
import {
  executeSessionQuery as executeQuery,
  makeSessionQueryRuntime as makeRuntime,
} from './sqlite-session-query-test-layer'

interface NodeFixture {
  readonly id: string
  readonly order: number
  readonly text: string
  readonly runId?: string
}

function insertSession(
  sql: SqlClient.SqlClient,
  session: { readonly id: string; readonly archived?: boolean; readonly chatFolder?: string },
) {
  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO sessions (
        id, pi_session_id, project_path, title, archived, created_at, updated_at
      ) VALUES (
        ${session.id}, ${`pi-${session.id}`}, ${session.chatFolder ? null : '/project-a'},
        ${`Session ${session.id}`}, ${session.archived ? 1 : 0}, ${1}, ${1}
      )
    `
    if (!session.chatFolder) return
    yield* sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
      ) VALUES (
        ${`chat-folder-${session.id}`}, ${null}, ${'chat-folder'}, ${session.chatFolder},
        ${'ready'}, ${1}, ${1}
      )
    `
    yield* sql`
      INSERT INTO session_workspace_bindings (session_id, workspace_id, bound_at)
      VALUES (${session.id}, ${`chat-folder-${session.id}`}, ${1})
    `
  })
}

function insertNodes(sql: SqlClient.SqlClient, sessionId: string, nodes: readonly NodeFixture[]) {
  return Effect.forEach(
    nodes,
    (node) => sql`
      INSERT INTO session_nodes (
        id, session_id, kind, role, timestamp_ms, content_json,
        metadata_json, branch_hint_id, created_order
      ) VALUES (
        ${node.id}, ${sessionId}, ${'message'}, ${'assistant'}, ${node.order},
        ${JSON.stringify({ text: node.text })},
        ${JSON.stringify(node.runId ? { openWaggle: { runId: node.runId } } : {})},
        ${`${sessionId}:main`}, ${node.order}
      )
    `,
    { discard: true },
  )
}

function sessionsOf(outcome: SessionQueryOutcome) {
  if (outcome.operation !== 'search' || !('sessions' in outcome)) {
    throw new Error(`Search failed: ${JSON.stringify(outcome)}`)
  }
  return outcome.sessions
}

// #622 decision 1, amended after stage 0: hive search stands in for history, so a Chat searches
// every Chat, and a transcript match names its best message with a snippet from it.
describe('SQLite Session search as history', () => {
  let temporaryRoot = ''
  let runtime: ReturnType<typeof makeRuntime>

  beforeEach(async () => {
    temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-history-search-'))
    runtime = makeRuntime(path.join(temporaryRoot, 'history.sqlite'))
  })

  afterEach(async () => {
    await runtime.dispose()
    await fs.rm(temporaryRoot, { recursive: true, force: true })
  })

  it('searches only Chats with chats: true, archived ones when included', async () => {
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* insertSession(sql, { id: 'chat-open', chatFolder: '/chats/open' })
        yield* insertSession(sql, { id: 'chat-archived', chatFolder: '/chats/old', archived: true })
        yield* insertSession(sql, { id: 'project-session' })
        for (const sessionId of ['chat-open', 'chat-archived', 'project-session']) {
          yield* insertNodes(sql, sessionId, [
            { id: `${sessionId}-node`, order: 0, text: 'the lighthouse decision' },
          ])
        }
        yield* refreshSessionTranscriptTerms(sql, ['chat-open', 'chat-archived', 'project-session'])
      }),
    )
    const search = async (query: Partial<Extract<SessionQuery, { operation: 'search' }>>) =>
      sessionsOf(
        (
          await executeQuery(runtime, {
            operation: 'search',
            query: 'lighthouse',
            searchScope: 'full-transcript',
            limit: 10,
            ...query,
          })
        ).outcome,
      )
        .map((session) => session.sessionId)
        .toSorted()

    expect(await search({ chats: true, includeArchived: true })).toEqual([
      'chat-archived',
      'chat-open',
    ])
    expect(await search({ chats: true })).toEqual(['chat-open'])
    expect(await search({ includeArchived: true })).toEqual([
      'chat-archived',
      'chat-open',
      'project-session',
    ])
    expect(await search({ chats: true, includeArchived: true, mode: 'hybrid' })).toEqual([
      'chat-archived',
      'chat-open',
    ])
  })

  it('points a transcript match at the message with the most searched words, the latest first', async () => {
    const filler = 'Some unrelated context about other work. '.repeat(12)
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* insertSession(sql, { id: 'history' })
        yield* insertNodes(sql, 'history', [
          { id: 'first-both', order: 0, text: 'lighthouse keeper, first try', runId: 'run-1' },
          { id: 'later-one', order: 1, text: 'only the lighthouse here', runId: 'run-2' },
          {
            id: 'latest-both',
            order: 2,
            text: `${filler}We decided the lighthouse keeper answers by bot. ${filler}`,
            runId: 'run-3',
          },
          { id: 'last-one', order: 3, text: 'keeper alone', runId: 'run-4' },
        ])
        yield* refreshSessionTranscriptTerms(sql, ['history'])
      }),
    )

    const [match] = sessionsOf(
      (
        await executeQuery(runtime, {
          operation: 'search',
          query: 'keeper lighthouse',
          searchScope: 'full-transcript',
          limit: 10,
        })
      ).outcome,
    )
    expect(match?.discoveryEvidence?.transcriptMatch).toEqual({
      nodeId: 'latest-both',
      runId: 'run-3',
      createdOrder: 2,
    })
    const snippet = match?.discoveryEvidence?.snippet ?? ''
    expect(snippet).toContain('We decided the lighthouse keeper answers by bot.')
    expect(snippet.length).toBeLessThanOrEqual(250)
    expect(snippet.startsWith('… ')).toBe(true)

    const [phrase] = sessionsOf(
      (
        await executeQuery(runtime, {
          operation: 'search',
          query: '"lighthouse keeper"',
          searchScope: 'full-transcript',
          limit: 10,
        })
      ).outcome,
    )
    expect(phrase?.discoveryEvidence?.transcriptMatch?.nodeId).toBe('latest-both')
  })

  it('names a best message even when no message holds every searched word', async () => {
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* insertSession(sql, { id: 'spread' })
        yield* insertNodes(sql, 'spread', [
          { id: 'alpha-old', order: 0, text: 'webhook first' },
          { id: 'beta', order: 1, text: 'discord second' },
          { id: 'alpha-new', order: 2, text: 'webhook again' },
        ])
        yield* refreshSessionTranscriptTerms(sql, ['spread'])
      }),
    )
    const [match] = sessionsOf(
      (
        await executeQuery(runtime, {
          operation: 'search',
          query: 'discord webhook',
          searchScope: 'full-transcript',
          limit: 10,
        })
      ).outcome,
    )
    expect(match?.discoveryEvidence).toMatchObject({
      snippet: 'webhook again',
      transcriptMatch: { nodeId: 'alpha-new', createdOrder: 2 },
    })
  })
})
