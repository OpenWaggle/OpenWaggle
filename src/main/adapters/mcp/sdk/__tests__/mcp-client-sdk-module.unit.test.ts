import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadMcpClientSdkModule } from '../mcp-client-sdk-module'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../mcp-client-sdk-module-file'

const EMITTED_FILE = '/app/out/main/mcp-client-sdk-module.js'

class LegacySseTransport {}
const EXPORTS = { SSEClientTransport: LegacySseTransport }

function runtime(exports: unknown = EXPORTS) {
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

describe('loading the emitted MCP client SDK module', () => {
  it('requires the file beside the main bundle and returns the SDK it exports', () => {
    const node = runtime()

    const sdk = loadMcpClientSdkModule(undefined, node.runtime)

    expect(Reflect.get(sdk, 'SSEClientTransport')).toBe(LegacySseTransport)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(MCP_CLIENT_SDK_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // OpenWaggle reads only the legacy SSE transport from it, when a server configured for SSE starts.
  it.each([
    ['no SSEClientTransport', {}],
    ['an SSEClientTransport that is not a class', { SSEClientTransport: {} }],
    ['no exports object', LegacySseTransport],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadMcpClientSdkModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the MCP client SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  it('writes the compile cache after the load, off the path of the connection that asked', () => {
    const node = runtime()

    loadMcpClientSdkModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
