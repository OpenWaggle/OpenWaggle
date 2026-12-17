import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { refreshSessionTranscriptTerms } from '../../services/session-transcript-term-projection'
import type { HiveToolResult } from './chat-hive-tool-results'
import {
  createChat,
  createProjectSession,
  isWorkerOf,
  runSql,
  setUpChatHiveHost,
  startPayload,
} from './chat-hive.test-harness'

/**
 * `hive search` as a Chat's history (#622 decision 1, amended after stage 0): a Chat finds what an
 * earlier, archived Chat said, with a snippet of it, and its Worker still reaches only its own
 * Sessions.
 */

const { state, getPathMock } = vi.hoisted(() => ({
  state: { userDataDir: '' },
  getPathMock: vi.fn(() => ''),
}))

getPathMock.mockImplementation(() => state.userDataDir)

vi.mock('electron', () => ({
  app: { getPath: getPathMock },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (value: Buffer) => value.toString('utf8'),
  },
}))

const chatHive = setUpChatHiveHost(state)

/** A message in `sessionId`'s transcript, indexed for search as the Host indexes one. */
function addMessage(sessionId: string, text: string, options: { readonly archive?: boolean } = {}) {
  return runSql((sql) =>
    Effect.gen(function* () {
      yield* sql`
        INSERT INTO session_nodes (
          id, session_id, pi_entry_type, kind, role, timestamp_ms, content_json, metadata_json,
          branch_hint_id, path_depth, created_order
        ) VALUES (
          ${`${sessionId}-history`}, ${sessionId}, ${'message'}, ${'message'}, ${'assistant'},
          ${1}, ${JSON.stringify({ text })}, ${'{}'}, ${`${sessionId}:main`}, ${0}, ${1_000}
        )
      `
      yield* refreshSessionTranscriptTerms(sql, [sessionId])
      if (options.archive) yield* sql`UPDATE sessions SET archived = 1 WHERE id = ${sessionId}`
    }),
  )
}

describe("A Chat's history search", () => {
  it('finds an archived Chat with a snippet, a project only with catalogScope all, and keeps a Worker to its own', async () => {
    const project = path.join(chatHive.host.root, 'projects', 'site')
    await fs.mkdir(project, { recursive: true })
    const projectSession = await createProjectSession(project)
    const earlierChat = await createChat('Plan the trip')
    const chatId = await createChat('Which flight did we book?')
    await addMessage(earlierChat, 'We booked the Lisbon flight for Tuesday morning.', {
      archive: true,
    })
    await addMessage(projectSession, 'The Lisbon office footer is fixed.')
    type Search = 'byDefault' | 'everything' | 'byWorker'
    const searches = Promise.withResolvers<Record<Search, HiveToolResult>>()
    const byWorker = Promise.withResolvers<HiveToolResult>()

    await chatHive.asPerson(startPayload(chatId, 'Which flight?'), async (turn) => {
      if (turn.sessionId === chatId && !turn.intent.hiveWake) {
        const byDefault = await turn.hive({ action: 'search', query: 'Lisbon flight' })
        const everything = await turn.hive({
          action: 'search',
          query: 'Lisbon',
          catalogScope: 'all',
        })
        await turn.hive({ action: 'spawn', objective: 'Look for the flight.' })
        searches.resolve({ byDefault, everything, byWorker: await byWorker.promise })
        return 'Searched.'
      }
      if (await isWorkerOf(turn.sessionId, chatId)) {
        byWorker.resolve(await turn.hive({ action: 'search', query: 'Lisbon' }))
      }
      return 'Done.'
    })

    const results = await searches.promise
    for (const result of Object.values(results)) expect(result.isError).toBe(false)
    expect(results.byDefault.text).toContain(earlierChat)
    expect(results.byDefault.text).toContain('"archived":true')
    expect(results.byDefault.text).toContain('We booked the Lisbon flight for Tuesday morning.')
    expect(results.byDefault.text).toContain(`"nodeId":"${earlierChat}-history"`)
    expect(results.byDefault.text).not.toContain(projectSession)
    expect(results.everything.text).toContain(earlierChat)
    expect(results.everything.text).toContain(projectSession)
    expect(results.byWorker.text).not.toContain(earlierChat)
    expect(results.byWorker.text).not.toContain(projectSession)
  })
})
