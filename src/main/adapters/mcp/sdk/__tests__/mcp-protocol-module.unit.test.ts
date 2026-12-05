import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadMcpProtocolModule } from '../mcp-protocol-module'
import { MCP_PROTOCOL_MODULE_FILE_NAME } from '../mcp-protocol-module-file'

const EMITTED_FILE = '/app/out/main/mcp-protocol-module.js'

const JSONRPCMessageSchema = { parse: (value: unknown) => value }

function runtime(exports: unknown = { JSONRPCMessageSchema }) {
  const deferred: (() => void)[] = []
  const requireFile = vi.fn((_file: string) => exports)
  const flushCompileCache = vi.fn(() => undefined)
  return {
    deferred,
    requireFile,
    flushCompileCache,
    runtime: {
      requireFile,
      flushCompileCache,
      defer: (work: () => void) => {
        deferred.push(work)
      },
    } satisfies MainLazyModuleFileRuntime,
  }
}

describe('loading the emitted MCP protocol module', () => {
  it('requires the file beside the main bundle and returns the JSON-RPC message schema', () => {
    const node = runtime()

    const protocol = loadMcpProtocolModule(undefined, node.runtime)

    expect(protocol.JSONRPCMessageSchema).toBe(JSONRPCMessageSchema)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(MCP_PROTOCOL_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // The legacy SSE and WebSocket transports parse every message with it.
  it.each([
    ['no JSONRPCMessageSchema', {}],
    ['a JSONRPCMessageSchema with no parse', { JSONRPCMessageSchema: {} }],
    ['a parse that is not a function', { JSONRPCMessageSchema: { parse: 'parse' } }],
    ['no exports object', JSONRPCMessageSchema.parse],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadMcpProtocolModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the MCP protocol module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the file every start.
  it('writes the compile cache after the load, off the path of the message that asked', () => {
    const node = runtime()

    loadMcpProtocolModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
