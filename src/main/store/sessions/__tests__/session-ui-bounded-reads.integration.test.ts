import lifecycleFs from 'node:fs/promises'
import lifecycleOs from 'node:os'
import lifecyclePath from 'node:path'
import { SessionId, SessionNodeId } from '@shared/types/brand'
import { sessionDetailView, sessionWorkspaceView } from '@shared/utils/session-data-view'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as AppRuntime from '../../../runtime'
import { BOUNDED_TOOL_OUTPUT } from '../../../ports/session-repository'
import { createSession, getSessionDetail, persistSessionSnapshot } from '../../session-details'
import { BOUNDED_TOOL_RESULT_CONTENT_BYTES } from '../../session-details/node-content-column'
import { BOUNDED_DETAIL_INLINE_CONTENT_BYTES } from '../../session-details/session-detail-window'
import { getSessionTree } from '../session-tree'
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
    lifecyclePath.join(lifecycleOs.tmpdir(), 'ow-ui-bounded-reads-'),
  )
  runtime = await import('../../../runtime')
  await runtime.resetAppRuntimeForTests()
}, 60_000)

afterAll(async () => {
  await runtime.resetAppRuntimeForTests()
  await lifecycleFs.rm(state.userDataDir, { recursive: true, force: true })
})

function meterSqliteWork() {
  const probe = new Database(':memory:')
  const proto: {
    all: (...params: unknown[]) => unknown[]
    get: (...params: unknown[]) => unknown
    run: (...params: unknown[]) => unknown
  } = Object.getPrototypeOf(probe.prepare('SELECT 1'))
  probe.close()
  const orig = { all: proto.all, get: proto.get, run: proto.run }
  let statements = 0
  let rows = 0
  proto.all = function all(...params) {
    statements += 1
    const result = orig.all.apply(this, params)
    rows += result.length
    return result
  }
  proto.get = function get(...params) {
    statements += 1
    const result = orig.get.apply(this, params)
    if (result !== undefined) rows += 1
    return result
  }
  proto.run = function run(...params) {
    statements += 1
    return orig.run.apply(this, params)
  }
  return {
    take() {
      const work = { statements, rows }
      statements = 0
      rows = 0
      return work
    },
    restore() {
      Object.assign(proto, orig)
    },
  }
}

const LARGE_SCREENSHOT = 'iVBORw0KGgo'.repeat(BOUNDED_TOOL_RESULT_CONTENT_BYTES / 4)
const LARGE_TEXT = 'A'.repeat(BOUNDED_DETAIL_INLINE_CONTENT_BYTES + 2_048)

function toolResultNode(id: string, parentId: string | null, order: number, payload: string) {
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
            result: {
              content: [{ type: 'image', data: payload, mimeType: 'image/png' }],
            },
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

function textNode(
  id: string,
  parentId: string | null,
  order: number,
  role: 'user' | 'assistant',
  text: string,
) {
  return {
    id,
    parentId,
    piEntryType: 'message',
    kind: role === 'user' ? ('user_message' as const) : ('assistant_message' as const),
    role,
    timestampMs: order + 1,
    contentJson: JSON.stringify({
      parts: [{ type: 'text', text }],
      model: role === 'assistant' ? 'openai/gpt-5' : null,
    }),
    metadataJson: '{}',
    pathDepth: order,
    createdOrder: order,
  }
}

async function seedMultiTurnSession(prefix: string) {
  const piSessionId = `pi-ui-bounded-reads-${prefix}`
  const session = await createSession({
    projectPath: '/tmp/project-ui-bounded-reads',
    piSessionId,
  })
  const sessionId = SessionId(String(session.id))
  const id = (index: number) => `${prefix}-n${String(index)}`
  const nodes = [
    textNode(id(0), null, 0, 'user', LARGE_TEXT),
    toolResultNode(id(1), id(0), 1, LARGE_SCREENSHOT),
    textNode(id(2), id(1), 2, 'assistant', 'short reply 1'),
    textNode(id(3), id(2), 3, 'user', 'short prompt 2'),
    toolResultNode(id(4), id(3), 4, LARGE_SCREENSHOT),
    textNode(id(5), id(4), 5, 'assistant', LARGE_TEXT),
  ]
  await persistSessionSnapshot({
    sessionId,
    piSessionId,
    activeNodeId: id(5),
    nodes,
  })
  return { sessionId, piSessionId, id }
}

describe('two-phase bounded Session UI reads (#691)', () => {
  it('avoids Phase 2 content queries in getSessionWorkspace for out-of-window and cached screenshots', async () => {
    const { sessionId, id } = await seedMultiTurnSession('ws')
    const meter = meterSqliteWork()
    try {
      // Window covers only [n4, n5]; n1 is out of window and n4 is uncached -> Phase 2 fetches only n4 (1 row).
      meter.take()
      const uncachedWorkspace = await getSessionWorkspace(sessionId, undefined, {
        viewOnly: true,
        request: { window: { minEntries: 2 } },
        nodeMutationRevision: 3,
      })
      const uncachedWork = meter.take()
      expect(uncachedWorkspace).not.toBeNull()
      const n1Tree = uncachedWorkspace?.tree.nodes.find((node) => node.id === id(1))
      const n4Path = uncachedWorkspace?.transcriptPath.find((entry) => entry.node.id === id(4))
      // Out-of-window n1 stayed bounded; uncached in-window n4 received full image data.
      expect(n1Tree?.contentJson.length).toBeLessThan(1024)
      expect(n4Path?.node.contentJson).toContain(LARGE_SCREENSHOT)

      // When n4 is already cached at the same revision, Phase 2 skips SQLite completely (1 fewer query & row).
      meter.take()
      const cachedWorkspace = await getSessionWorkspace(sessionId, undefined, {
        viewOnly: true,
        request: {
          window: { minEntries: 2 },
          cached: { nodeMutationRevision: 3, nodeIds: [SessionNodeId(id(4))] },
        },
        nodeMutationRevision: 3,
      })
      const cachedWork = meter.take()
      expect(cachedWork.statements).toBe(uncachedWork.statements - 1)
      expect(cachedWork.rows).toBe(uncachedWork.rows - 1)
      const cachedView = cachedWorkspace
        ? sessionWorkspaceView(
            cachedWorkspace,
            {
              window: { minEntries: 2 },
              cached: { nodeMutationRevision: 3, nodeIds: [SessionNodeId(id(4))] },
            },
            3,
          )
        : null
      expect(cachedView?.transcriptPath.map((entry) => entry.contentOmitted === true)).toEqual([
        true,
        false,
      ])

      // One-off getSessionWorkspace with no window request still returns full content on every node.
      const fullWorkspace = await getSessionWorkspace(sessionId)
      expect(fullWorkspace?.transcriptPath[1]?.node.contentJson).toContain(LARGE_SCREENSHOT)
      expect(fullWorkspace?.transcriptPath[4]?.node.contentJson).toContain(LARGE_SCREENSHOT)
    } finally {
      meter.restore()
    }
  })

  it('fetches full content in getSessionDetail only for uncached messages in the returned window', async () => {
    const { sessionId, id } = await seedMultiTurnSession('detail')
    const fullDetail = await getSessionDetail(sessionId)
    expect(fullDetail).not.toBeNull()
    const meter = meterSqliteWork()
    try {
      // Window of newest 2 messages [n4, n5]: both are large, so Phase 2 fetches 2 rows (never n0 or n1).
      const windowCursor = {
        nodeMutationRevision: 0,
        messageCount: 0,
        lastMessageId: null,
        maxMessages: 2,
      }
      meter.take()
      const windowed = await getSessionDetail(sessionId, {
        cursor: windowCursor,
        nodeMutationRevision: 5,
      })
      const windowWork = meter.take()
      expect(windowed).toEqual(sessionDetailView(fullDetail, windowCursor, 5))
      // 1 session row + 6 candidate rows + 2 Phase 2 content rows = 9 rows total.
      expect(windowWork.statements).toBe(3)
      expect(windowWork.rows).toBe(9)

      // Incremental cursor already holding all 6 messages: 0 appended -> no Phase 2 query runs at all.
      const upToDateCursor = {
        nodeMutationRevision: 5,
        messageCount: 6,
        lastMessageId: id(5),
        maxMessages: 2,
      }
      meter.take()
      const upToDate = await getSessionDetail(sessionId, {
        cursor: upToDateCursor,
        nodeMutationRevision: 5,
      })
      const upToDateWork = meter.take()
      expect(upToDate).toEqual(sessionDetailView(fullDetail, upToDateCursor, 5))
      expect(upToDateWork.statements).toBe(2)
      expect(upToDateWork.rows).toBe(7)
    } finally {
      meter.restore()
    }
  })

  it('leaves large tool outputs bounded in getSessionTree(BOUNDED_TOOL_OUTPUT) and yields while hashing snapshots', async () => {
    const { sessionId, piSessionId, id } = await seedMultiTurnSession('tree')
    const tree = await getSessionTree(sessionId, BOUNDED_TOOL_OUTPUT)
    expect(tree?.nodes.find((node) => node.id === id(1))?.contentJson.length).toBeLessThan(1024)
    expect(tree?.nodes.find((node) => node.id === id(4))?.contentJson.length).toBeLessThan(1024)

    // Verify snapshot hashing yields to pending macrotasks when a slice exceeds 20 ms.
    let nowMs = 0
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      nowMs += 25
      return nowMs
    })
    let macrotaskRanDuringPersist = false
    try {
      const persisting = persistSessionSnapshot({
        sessionId,
        piSessionId,
        activeNodeId: 'yield-node-3',
        nodes: Array.from({ length: 4 }, (_, index) =>
          textNode(
            `yield-node-${String(index)}`,
            index === 0 ? null : `yield-node-${String(index - 1)}`,
            index,
            index % 2 === 0 ? 'user' : 'assistant',
            `message ${String(index)}`,
          ),
        ),
      })
      setImmediate(() => {
        macrotaskRanDuringPersist = true
      })
      await persisting
      expect(macrotaskRanDuringPersist).toBe(true)
    } finally {
      nowSpy.mockRestore()
    }
  })
})
