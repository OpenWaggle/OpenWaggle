/**
 * What the Bedrock smoke's local servers send and what its requests carry
 * (pi-main-bundle-bedrock-smoke.ts). The framing is AWS's event stream, as
 * src/main/adapters/pi/__tests__/bedrock-event-stream.test-utils.ts writes it; that module imports
 * Pi's Bedrock module at its top level, which in the bundle would load the AWS SDK at startup.
 */
import { crc32 } from 'node:zlib'

const loadPiAi = () => import('@earendil-works/pi-ai/compat')
type PiAi = Awaited<ReturnType<typeof loadPiAi>>
type BedrockModel = Parameters<PiAi['stream']>[0]
type PiContext = Parameters<PiAi['stream']>[1]

const EVENT_STREAM_STRING_HEADER = 7
const PRELUDE_BYTES = 8
const CRC_BYTES = 4
/** A 1x1 transparent PNG. */
const PNG_PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

export interface BedrockReply {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Buffer | string
}

function eventStreamHeader(name: string, value: string) {
  const nameBytes = Buffer.from(name)
  const valueBytes = Buffer.from(value)
  const header = Buffer.alloc(1 + nameBytes.length + 1 + 2 + valueBytes.length)
  header.writeUInt8(nameBytes.length, 0)
  nameBytes.copy(header, 1)
  header.writeUInt8(EVENT_STREAM_STRING_HEADER, 1 + nameBytes.length)
  header.writeUInt16BE(valueBytes.length, 2 + nameBytes.length)
  valueBytes.copy(header, 4 + nameBytes.length)
  return header
}

/** One `application/vnd.amazon.eventstream` message, as Bedrock sends it. */
function bedrockEventFrame(eventType: string, payload: unknown) {
  const headers = Buffer.concat([
    eventStreamHeader(':event-type', eventType),
    eventStreamHeader(':content-type', 'application/json'),
    eventStreamHeader(':message-type', 'event'),
  ])
  const body = Buffer.from(JSON.stringify(payload))
  const prelude = Buffer.alloc(PRELUDE_BYTES)
  prelude.writeUInt32BE(PRELUDE_BYTES + CRC_BYTES + headers.length + body.length + CRC_BYTES, 0)
  prelude.writeUInt32BE(headers.length, 4)
  const preludeCrc = Buffer.alloc(CRC_BYTES)
  preludeCrc.writeUInt32BE(crc32(prelude), 0)
  const message = Buffer.concat([prelude, preludeCrc, headers, body])
  const messageCrc = Buffer.alloc(CRC_BYTES)
  messageCrc.writeUInt32BE(crc32(message), 0)
  return Buffer.concat([message, messageCrc])
}

/** A whole Converse stream answering with `answer`, in words. */
export function bedrockAnswerFrames(answer: string) {
  return Buffer.concat([
    bedrockEventFrame('messageStart', { role: 'assistant' }),
    ...answer
      .split(/(?= )/u)
      .map((text) =>
        bedrockEventFrame('contentBlockDelta', { contentBlockIndex: 0, delta: { text } }),
      ),
    bedrockEventFrame('contentBlockStop', { contentBlockIndex: 0 }),
    bedrockEventFrame('messageStop', { stopReason: 'end_turn' }),
    bedrockEventFrame('metadata', {
      usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
      metrics: { latencyMs: 1 },
    }),
  ])
}

/** An error as Bedrock's REST protocol sends it: the type in a header, the message in the body. */
export function rejection(status: number, type: string, message: string) {
  const reply: BedrockReply = {
    status,
    headers: { 'content-type': 'application/json', 'x-amzn-errortype': type },
    body: JSON.stringify({ message }),
  }
  return reply
}

/**
 * A conversation that makes Pi read the SDK's enums as it builds the request: an image (its
 * format), a failed tool result (its status), and a Claude model's cache points. Its one tool
 * prefers strict sampling, which Claude on Bedrock supports.
 */
export function bedrockSmokeContext(model: BedrockModel) {
  const context: PiContext = {
    systemPrompt: 'You answer the smoke test.',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe the image with the tool.' },
          { type: 'image', data: PNG_PIXEL, mimeType: 'image/png' },
        ],
        timestamp: 0,
      },
      {
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'tool-smoke', name: 'smoke_tool', arguments: { value: 'png' } },
        ],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'toolUse',
        timestamp: 1,
      },
      {
        role: 'toolResult',
        toolCallId: 'tool-smoke',
        toolName: 'smoke_tool',
        content: [{ type: 'text', text: 'The tool could not see the image.' }],
        isError: true,
        timestamp: 2,
      },
    ],
    tools: [
      {
        name: 'smoke_tool',
        description: 'Describes an image for the smoke test.',
        parameters: {
          type: 'object',
          properties: { value: { type: 'string' } },
          required: ['value'],
          additionalProperties: false,
        },
        constrainedSampling: { type: 'json_schema', strict: 'prefer' },
      },
    ],
  }
  return context
}
