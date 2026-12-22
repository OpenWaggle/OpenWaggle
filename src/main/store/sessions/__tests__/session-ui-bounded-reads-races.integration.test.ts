import lifecycleFs from 'node:fs/promises'
import lifecycleOs from 'node:os'
import lifecyclePath from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as AppRuntime from '../../../runtime'
import {
  createSession,
  getSessionDetail,
  listSessionDetails,
  persistSessionSnapshot,
} from '../../session-details'
import {
  BOUNDED_TOOL_OUTPUT_NOTE_PREFIX,
  BOUNDED_TOOL_RESULT_CONTENT_BYTES,
} from '../../session-details/node-content-column'
import { BOUNDED_DETAIL_INLINE_CONTENT_BYTES } from '../../session-details/session-detail-window'
import { runStoreEffect } from '../../store-runtime'
import { getSessionWorkspace } from '../session-workspace'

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

let runtime: typeof AppRuntime

beforeAll(async () => {
  state.userDataDir = await lifecycleFs.mkdtemp(
    lifecyclePath.join(lifecycleOs.tmpdir(), 'ow-ui-bounded-races-'),
  )
  runtime = await import('../../../runtime')
  await runtime.resetAppRuntimeForTests()
}, 60_000)

afterAll(async () => {
  await runtime.resetAppRuntimeForTests()
  await lifecycleFs.rm(state.userDataDir, { recursive: true, force: true })
})

const LARGE_SCREENSHOT = 'iVBORw0KGgo'.repeat(BOUNDED_TOOL_RESULT_CONTENT_BYTES / 4)
const LARGE_TEXT = 'A'.repeat(BOUNDED_DETAIL_INLINE_CONTENT_BYTES + 2_048)

function buildNode(
  kind: 'text' | 'tool',
  id: string,
  parentId: string | null,
  order: number,
  payload: string,
) {
  if (kind === 'tool') {
    return {
      id,
      parentId,
      piEntryType: 'message',
      kind: 'tool_result' as const,
      role: null,
      timestampMs: order + 1,
      contentJson: JSON.stringify({
        parts: [
          {
            type: 'tool-result',
            toolResult: {
              id: `call-${id}`,
              name: 'read',
              args: {},
              result: { content: [{ type: 'image', data: payload, mimeType: 'image/png' }] },
              isError: false,
              duration: 5,
            },
          },
        ],
        model: null,
      }),
      metadataJson: '{}',
      pathDepth: order,
      createdOrder: order,
    }
  }
  const role = order % 2 === 0 ? ('user' as const) : ('assistant' as const)
  return {
    id,
    parentId,
    piEntryType: 'message',
    kind: role === 'user' ? ('user_message' as const) : ('assistant_message' as const),
    role,
    timestampMs: order + 1,
    contentJson: JSON.stringify({
      parts: [{ type: 'text', text: payload }],
      model: role === 'assistant' ? 'openai/gpt-5' : null,
    }),
    metadataJson: '{}',
    pathDepth: order,
    createdOrder: order,
  }
}

interface SqliteStatementLike {
  readonly source: string
  readonly database: Database.Database
  all: (...params: unknown[]) => unknown[]
}

/**
 * Intercepts Phase 2 batched `json_each` reads right before execution so tests can inject a
 * deterministic Phase 1 -> Phase 2 mutation without relying on timers.
 */
function interceptPhase2BatchReads(onBeforeRead: (hit: number, db: Database.Database) => void) {
  const probe = new Database(':memory:')
  const proto: SqliteStatementLike = Object.getPrototypeOf(probe.prepare('SELECT 1'))
  probe.close()
  const origAll = proto.all
  let hits = 0
  proto.all = function all(...params) {
    if (this.source.includes('json_each')) {
      hits += 1
      onBeforeRead(hits, this.database)
    }
    return origAll.apply(this, params)
  }
  return {
    get hits() {
      return hits
    },
    restore() {
      proto.all = origAll
    },
  }
}

async function seedFourLargeNodes(prefix: string, kind: 'text' | 'tool') {
  const piSessionId = `pi-bounded-race-${prefix}`
  const session = await createSession({
    projectPath: `/tmp/project-bounded-race-${prefix}`,
    piSessionId,
  })
  const sessionId = SessionId(String(session.id))
  const id = (index: number) => `${prefix}-n${String(index)}`
  const nodes = Array.from({ length: 4 }, (_, index) =>
    buildNode(
      kind,
      id(index),
      index === 0 ? null : id(index - 1),
      index,
      kind === 'tool' ? LARGE_SCREENSHOT : `${LARGE_TEXT}-${String(index)}`,
    ),
  )
  await persistSessionSnapshot({ sessionId, piSessionId, activeNodeId: id(3), nodes })
  return { sessionId, id }
}

function deleteTailNode(
  db: Database.Database,
  sessionId: string,
  nodeId: string,
  nextHead: string,
) {
  db.prepare('UPDATE sessions SET last_active_node_id = ? WHERE id = ?').run(nextHead, sessionId)
  db.prepare(
    'UPDATE session_branches SET head_node_id = ? WHERE session_id = ? AND head_node_id = ?',
  ).run(nextHead, sessionId, nodeId)
  db.prepare('DELETE FROM session_nodes WHERE session_id = ? AND id = ?').run(sessionId, nodeId)
}

async function withPhase2Deletes<T>(
  sessionId: SessionId,
  deletes: readonly (readonly [string, string])[],
  run: () => Promise<T>,
) {
  const hook = interceptPhase2BatchReads((hit, db) => {
    const pair = deletes[hit - 1]
    if (pair) {
      deleteTailNode(db, String(sessionId), pair[0], pair[1])
    }
  })
  try {
    return { result: await run(), hits: hook.hits }
  } finally {
    hook.restore()
  }
}

describe('bounded Session UI read hydration errors and Phase 1 -> Phase 2 races (#691)', () => {
  it('returns null and logs a warning instead of throwing a defect when hydrating a corrupt node on both sliced and windowed paths', async () => {
    const healthy = await seedFourLargeNodes('corrupt-healthy', 'text')
    const corrupt = await seedFourLargeNodes('corrupt-broken', 'text')
    // Valid JSON array `parts` (passes SQLite search trigger) with invalid message part shape.
    const corruptPayload = JSON.stringify({
      parts: [
        { type: 'text', text: 12345, padding: 'X'.repeat(BOUNDED_DETAIL_INLINE_CONTENT_BYTES) },
      ],
    })
    await runStoreEffect(
      Effect.flatMap(
        SqlClient.SqlClient,
        (sql) => sql`
          UPDATE session_nodes
          SET content_json = ${corruptPayload}
          WHERE session_id = ${corrupt.sessionId} AND id = ${corrupt.id(3)}
        `,
      ),
    )

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      await expect(getSessionDetail(corrupt.sessionId)).resolves.toBeNull()
      await expect(
        getSessionDetail(corrupt.sessionId, {
          cursor: { nodeMutationRevision: 0, messageCount: 0, lastMessageId: null, maxMessages: 2 },
          nodeMutationRevision: 0,
        }),
      ).resolves.toBeNull()

      const listed = await listSessionDetails()
      expect(listed.some((item) => item.id === healthy.sessionId)).toBe(true)
      expect(listed.some((item) => item.id === corrupt.sessionId)).toBe(false)
      expect(warnSpy.mock.calls.flat().join('\n')).toContain(
        'Failed to hydrate session-backed session',
      )
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('retries once and falls back to an atomic full read when Phase 2 misses rows in loadWindowedSessionDetail', async () => {
    const cursor = { nodeMutationRevision: 0, messageCount: 0, lastMessageId: null, maxMessages: 4 }
    const single = await seedFourLargeNodes('detail-retry', 'text')
    const retried = await withPhase2Deletes(single.sessionId, [[single.id(3), single.id(2)]], () =>
      getSessionDetail(single.sessionId, { cursor, nodeMutationRevision: 0 }),
    )
    expect(retried.hits).toBe(2)
    expect(retried.result?.messages.map((message) => String(message.id))).toEqual([
      single.id(0),
      single.id(1),
      single.id(2),
    ])

    const double = await seedFourLargeNodes('detail-fallback', 'text')
    const fellBack = await withPhase2Deletes(
      double.sessionId,
      [
        [double.id(3), double.id(2)],
        [double.id(2), double.id(1)],
      ],
      () => getSessionDetail(double.sessionId, { cursor, nodeMutationRevision: 0 }),
    )
    expect(fellBack.hits).toBe(2)
    expect(fellBack.result?.messages.map((message) => String(message.id))).toEqual([
      double.id(0),
      double.id(1),
    ])
  })

  it('retries once and falls back to an atomic full read so getSessionWorkspace never surfaces bounded placeholders', async () => {
    const options = { viewOnly: true, request: { window: { minEntries: 4 } } } as const
    const single = await seedFourLargeNodes('ws-retry', 'tool')
    const retried = await withPhase2Deletes(single.sessionId, [[single.id(3), single.id(2)]], () =>
      getSessionWorkspace(single.sessionId, undefined, options),
    )
    expect(retried.hits).toBe(2)
    expect(retried.result?.transcriptPath.map((entry) => String(entry.node.id))).toEqual([
      single.id(0),
      single.id(1),
      single.id(2),
    ])
    for (const entry of retried.result?.transcriptPath ?? []) {
      expect(entry.node.contentJson).not.toContain(BOUNDED_TOOL_OUTPUT_NOTE_PREFIX)
      expect(entry.node.contentJson).toContain(LARGE_SCREENSHOT)
    }

    const double = await seedFourLargeNodes('ws-fallback', 'tool')
    const fellBack = await withPhase2Deletes(
      double.sessionId,
      [
        [double.id(3), double.id(2)],
        [double.id(2), double.id(1)],
      ],
      () => getSessionWorkspace(double.sessionId, undefined, options),
    )
    expect(fellBack.hits).toBe(2)
    expect(fellBack.result?.transcriptPath.map((entry) => String(entry.node.id))).toEqual([
      double.id(0),
      double.id(1),
    ])
    for (const entry of fellBack.result?.transcriptPath ?? []) {
      expect(entry.node.contentJson).not.toContain(BOUNDED_TOOL_OUTPUT_NOTE_PREFIX)
      expect(entry.node.contentJson).toContain(LARGE_SCREENSHOT)
    }
  })
})
