import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../utils/main-lazy-module-file'
import { loadMcpServerSdkModule } from '../mcp-server-sdk-module'
import * as entry from '../mcp-server-sdk-module-entry'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'
import { MCP_SERVER_SDK_EXPORTS } from '../mcp-server-sdk-module-file'

const EMITTED_FILE = '/app/out/main/mcp-server-sdk-module.js'

class McpServer {}
const EXPORTS = Object.fromEntries(
  MCP_SERVER_SDK_EXPORTS.map((name) => [name, name === 'McpServer' ? McpServer : () => name]),
)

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

describe('the MCP server SDK module the main build emits', () => {
  // The loader checks these names, so they must be everything the server code reads from the file.
  it('is built from an entry that exports exactly the SDK functions the server uses', () => {
    expect(Object.keys(entry).toSorted()).toEqual([...MCP_SERVER_SDK_EXPORTS].toSorted())
    for (const name of MCP_SERVER_SDK_EXPORTS) {
      expect(typeof Reflect.get(entry, name)).toBe('function')
    }
  })
})

describe('loading the emitted MCP server SDK module', () => {
  it('requires the file beside the main bundle and returns the SDK functions it exports', () => {
    const node = runtime()

    const sdk = loadMcpServerSdkModule(undefined, node.runtime)

    expect(sdk.McpServer).toBe(McpServer)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(MCP_SERVER_SDK_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // `openwaggle mcp serve` reads each of them while it starts serving: a missing one fails it there.
  it.each([
    ['no McpServer', { ...EXPORTS, McpServer: undefined }],
    ['a toNodeHandler that is not a function', { ...EXPORTS, toNodeHandler: {} }],
    ['no serveStdio', { ...EXPORTS, serveStdio: undefined }],
    ['no exports object', McpServer],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadMcpServerSdkModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the MCP server SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // `openwaggle mcp serve` runs until its client leaves: the cache entry is written as it starts.
  it('writes the compile cache after the load, off the path of the server that asked', () => {
    const node = runtime()

    loadMcpServerSdkModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
