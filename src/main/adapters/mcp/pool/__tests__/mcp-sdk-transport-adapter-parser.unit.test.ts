import type { JSONRPCMessage, Transport } from '@modelcontextprotocol/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { McpSdkTransportAdapter } from '../mcp-sdk-transport-adapter'

const parser = vi.hoisted(() => {
  const parse = vi.fn((value: unknown) => {
    if (typeof value === 'object' && value !== null && 'method' in value) {
      return { jsonrpc: '2.0' as const, id: 1, method: `parsed:${String(value.method)}` }
    }
    throw new Error('not a JSON-RPC message')
  })
  return { parse, load: vi.fn(async () => ({ parseJSONRPCMessage: parse })) }
})

vi.mock('../../sdk/mcp-client-sdk', () => ({ loadMcpClientSdk: parser.load }))

class FakeSdkTransport implements Transport {
  readonly events: string[] = []
  sent: JSONRPCMessage[] = []
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage) => void

  async start() {
    this.events.push(`start after ${String(parser.load.mock.calls.length)} parser loads`)
  }

  async send(message: JSONRPCMessage) {
    this.sent.push(message)
  }

  async close() {
    this.onclose?.()
  }
}

beforeEach(() => {
  parser.load.mockClear()
  parser.parse.mockClear()
})

describe('the MCP SDK transport adapter and the SDK message parser', () => {
  // The SDK is a file of its own in a built app: only a legacy connection that starts loads it.
  it('loads the parser when it starts, before the transport starts, and not when it is made', async () => {
    const sdk = new FakeSdkTransport()
    const adapter = new McpSdkTransportAdapter(sdk)

    expect(parser.load).not.toHaveBeenCalled()
    await adapter.start()

    expect(sdk.events).toEqual(['start after 1 parser loads'])
  })

  // As before the parser loaded lazily: a message it refuses throws where it is sent.
  it('parses what it sends once started, and throws before sending a message it refuses', async () => {
    const sdk = new FakeSdkTransport()
    const adapter = new McpSdkTransportAdapter(sdk)
    await adapter.start()

    await adapter.send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(() => adapter.send({ jsonrpc: '2.0', id: 2, result: {} })).toThrow(
      'not a JSON-RPC message',
    )

    expect(sdk.sent).toEqual([{ jsonrpc: '2.0', id: 1, method: 'parsed:tools/list' }])
  })

  it('parses a message sent before it started once the parser has loaded', async () => {
    const sdk = new FakeSdkTransport()
    const adapter = new McpSdkTransportAdapter(sdk)

    await adapter.send({ jsonrpc: '2.0', id: 1, method: 'ping' })

    expect(parser.load).toHaveBeenCalledTimes(1)
    expect(sdk.sent).toEqual([{ jsonrpc: '2.0', id: 1, method: 'parsed:ping' }])
  })
})
