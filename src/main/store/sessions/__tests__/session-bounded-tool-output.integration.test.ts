import lifecycleFs from 'node:fs/promises'
import lifecycleOs from 'node:os'
import lifecyclePath from 'node:path'
import { SessionId } from '@shared/types/brand'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOUNDED_TOOL_OUTPUT } from '../../../ports/session-repository'
import { createSession, getSessionDetail, persistSessionSnapshot } from '../../session-details'
import {
  BOUNDED_TOOL_OUTPUT_NOTE_PREFIX,
  BOUNDED_TOOL_RESULT_CONTENT_BYTES,
} from '../../session-details/node-content-column'
import { getSessionResourceProjectionNodes } from '../session-resource-projection'
import { getSessionTree } from '../session-tree'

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

beforeEach(async () => {
  state.userDataDir = await lifecycleFs.mkdtemp(
    lifecyclePath.join(lifecycleOs.tmpdir(), 'ow-bounded-tool-output-'),
  )
  const { resetAppRuntimeForTests } = await import('../../../runtime')
  await resetAppRuntimeForTests()
})

afterEach(async () => {
  const temporaryDirectory = state.userDataDir
  const { resetAppRuntimeForTests } = await import('../../../runtime')
  await resetAppRuntimeForTests()
  await lifecycleFs.rm(temporaryDirectory, { recursive: true, force: true })
})

/** A screenshot's worth of base64, as the `read` tool stores it in its result. */
const IMAGE_DATA = 'iVBORw0KGgo'.repeat(BOUNDED_TOOL_RESULT_CONTENT_BYTES / 4)
const IMAGE_RESULT = {
  content: [
    { type: 'text', text: 'Read image file [image/png]' },
    { type: 'image', data: IMAGE_DATA, mimeType: 'image/png' },
  ],
}
const NESTED_CALLS = { calls: [{ id: 'nested', name: 'read', status: 'ok' }], complete: true }
const TEXT_RESULT = { content: [{ type: 'text', text: 'src/index.ts\n' }] }
/** A tool result node whose first part is not one: its content is returned as it is stored. */
const UNEXPECTED_CONTENT = JSON.stringify({
  parts: [{ type: 'text', text: IMAGE_DATA }],
  model: null,
})

function toolResultContent(id: string, result: unknown, extra: object = {}) {
  return JSON.stringify({
    parts: [
      {
        type: 'tool-result',
        toolResult: { id, name: 'read', args: {}, result, isError: false, duration: 3, ...extra },
      },
    ],
    model: null,
  })
}

const NODES = [
  {
    id: 'user',
    kind: 'user_message' as const,
    role: 'user' as const,
    contentJson: JSON.stringify({ parts: [{ type: 'text', text: 'Look at it' }], model: null }),
  },
  {
    id: 'assistant',
    kind: 'assistant_message' as const,
    role: 'assistant' as const,
    contentJson: JSON.stringify({
      parts: [{ type: 'tool-call', toolCall: { id: 'call-image', name: 'read', args: {} } }],
      model: 'openai/gpt-5',
    }),
  },
  {
    id: 'image-result',
    kind: 'tool_result' as const,
    role: null,
    contentJson: toolResultContent('call-image', IMAGE_RESULT, {
      details: { preview: IMAGE_DATA },
      nestedCalls: NESTED_CALLS,
    }),
  },
  {
    id: 'text-result',
    kind: 'tool_result' as const,
    role: null,
    contentJson: toolResultContent('call-text', TEXT_RESULT, { details: { lines: 1 } }),
  },
  {
    id: 'unexpected-result',
    kind: 'tool_result' as const,
    role: null,
    contentJson: UNEXPECTED_CONTENT,
  },
]

async function sessionWithToolOutput() {
  const session = await createSession({
    projectPath: '/tmp/project-bounded-tool-output',
    piSessionId: 'pi-bounded-tool-output',
    piSessionFile: '/tmp/pi-bounded-tool-output.jsonl',
  })
  const sessionId = SessionId(String(session.id))
  await persistSessionSnapshot({
    sessionId,
    piSessionId: 'pi-bounded-tool-output',
    piSessionFile: '/tmp/pi-bounded-tool-output.jsonl',
    activeNodeId: 'unexpected-result',
    nodes: NODES.map((node, index) => ({
      ...node,
      parentId: NODES[index - 1]?.id ?? null,
      piEntryType: 'message',
      timestampMs: index + 1,
      metadataJson: '{}',
      pathDepth: index,
      createdOrder: index,
    })),
  })
  return sessionId
}

function toolResultOf(message: { readonly parts: readonly unknown[] } | undefined) {
  const part = message?.parts[0]
  if (typeof part !== 'object' || part === null || !('toolResult' in part)) {
    throw new Error('The message holds no tool result')
  }
  return part.toolResult
}

describe('a bounded read of a Session (a Run loaded every image its tools ever read)', () => {
  it('leaves the output of a large tool result in the database and keeps every node', async () => {
    const sessionId = await sessionWithToolOutput()

    const tree = await getSessionTree(sessionId, BOUNDED_TOOL_OUTPUT)
    const detail = await getSessionDetail(sessionId, BOUNDED_TOOL_OUTPUT)

    expect(tree?.nodes.map((node) => String(node.id))).toEqual(NODES.map((node) => node.id))
    expect(detail?.messages.map((message) => String(message.id))).toEqual(
      NODES.map((node) => node.id),
    )
    const imageNode = tree?.nodes.find((node) => node.id === 'image-result')
    const note = `${BOUNDED_TOOL_OUTPUT_NOTE_PREFIX}${String(Buffer.byteLength(NODES[2]?.contentJson ?? ''))} bytes of content`
    const bounded = {
      id: 'call-image',
      name: 'read',
      args: {},
      result: { content: [{ type: 'text', text: note }] },
      isError: false,
      duration: 3,
    }
    expect(toolResultOf(imageNode?.message)).toEqual(bounded)
    expect(toolResultOf(detail?.messages[2])).toEqual(bounded)
    expect(imageNode?.contentJson.length).toBeLessThan(1024)
    expect(detail?.messages[1]?.model).toBe('openai/gpt-5')
  })

  it('returns a small tool result and content of an unexpected shape as they are stored', async () => {
    const sessionId = await sessionWithToolOutput()

    const tree = await getSessionTree(sessionId, BOUNDED_TOOL_OUTPUT)

    const textNode = tree?.nodes.find((node) => node.id === 'text-result')
    expect(textNode?.contentJson).toBe(NODES[3]?.contentJson)
    expect(toolResultOf(textNode?.message)).toMatchObject({
      result: TEXT_RESULT,
      details: { lines: 1 },
    })
    expect(tree?.nodes.find((node) => node.id === 'unexpected-result')?.contentJson).toBe(
      UNEXPECTED_CONTENT,
    )
  })

  it('still returns the whole output to a read that does not bound it', async () => {
    const sessionId = await sessionWithToolOutput()

    const tree = await getSessionTree(sessionId)
    const detail = await getSessionDetail(sessionId)
    const [node] = await getSessionResourceProjectionNodes(sessionId, ['image-result'])

    const whole = {
      result: IMAGE_RESULT,
      details: { preview: IMAGE_DATA },
      nestedCalls: NESTED_CALLS,
    }
    expect(
      toolResultOf(tree?.nodes.find((candidate) => candidate.id === 'image-result')?.message),
    ).toMatchObject(whole)
    expect(toolResultOf(detail?.messages[2])).toMatchObject(whole)
    expect(toolResultOf(node?.message)).toMatchObject(whole)
  })
})
