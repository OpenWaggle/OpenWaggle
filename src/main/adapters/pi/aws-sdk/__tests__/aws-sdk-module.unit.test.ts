import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { loadAwsSdkModule } from '../aws-sdk-module'
import { AWS_SDK_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'
import { type AWS_SDK_MODULE_IMPORTS } from '../aws-sdk-module-file'

const EMITTED_FILE = '/app/out/main/aws-sdk-module.js'

class BedrockRuntimeClient {}
const defaultProvider = () => async () => ({ accessKeyId: 'key', secretAccessKey: 'secret' })

/** The emitted file's exports: every name Pi imports from the AWS SDK and the proxy agents. */
function awsSdkExports(
  overrides: Partial<Record<keyof typeof AWS_SDK_MODULE_IMPORTS, unknown>> = {},
) {
  const enumOf = (value: string) => ({ VALUE: value })
  return {
    BedrockRuntimeClient,
    BedrockRuntimeServiceException: class BedrockRuntimeServiceException extends Error {},
    CachePointType: enumOf('default'),
    CacheTTL: enumOf('1h'),
    ConversationRole: enumOf('assistant'),
    ConverseStreamCommand: class ConverseStreamCommand {},
    ImageFormat: enumOf('png'),
    StopReason: enumOf('end_turn'),
    ToolResultStatus: enumOf('error'),
    defaultProvider,
    NodeHttp2Handler: class NodeHttp2Handler {},
    NodeHttpHandler: class NodeHttpHandler {},
    HttpProxyAgent: class HttpProxyAgent {},
    HttpsProxyAgent: class HttpsProxyAgent {},
    ...overrides,
  }
}

function runtime(exports: unknown = awsSdkExports()) {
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

describe('loading the emitted AWS SDK module', () => {
  it('requires the file beside the main bundle and returns what Pi imports', () => {
    const node = runtime()

    const sdk = loadAwsSdkModule(undefined, node.runtime)

    expect(sdk.BedrockRuntimeClient).toBe(BedrockRuntimeClient)
    expect(sdk.defaultProvider).toBe(defaultProvider)
    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(AWS_SDK_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
  })

  // Pi's Bedrock module reads them all as it loads: a file without one would fail the Run.
  it.each([
    ['no client class', awsSdkExports({ BedrockRuntimeClient: undefined })],
    ['an enum with no members', awsSdkExports({ StopReason: {} })],
    ['a credential chain that is not a function', awsSdkExports({ defaultProvider: {} })],
    ['no proxy agent', awsSdkExports({ HttpsProxyAgent: undefined })],
    ['no exports object', BedrockRuntimeClient],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadAwsSdkModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the AWS SDK module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the SDK every start.
  it('writes the compile cache after the load, off the path of the request that asked', () => {
    const node = runtime()

    loadAwsSdkModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
