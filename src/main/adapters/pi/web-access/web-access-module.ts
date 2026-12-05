import nodeModule, { createRequire } from 'node:module'
import path from 'node:path'
import * as piAi from '@earendil-works/pi-ai'
import * as piAiCompat from '@earendil-works/pi-ai/compat'
import * as piCodingAgent from '@earendil-works/pi-coding-agent'
import { isObjectValue } from '@shared/utils/object-shape'
import * as typebox from 'typebox'
import * as undici from 'undici'
import type { WebAccessModule } from './web-access-module-contract'
import { WEB_ACCESS_MODULE_FILE_NAME, type WebAccessPeers } from './web-access-module-file'

/** The main bundle's own copies of the packages the emitted file leaves out. */
const WEB_ACCESS_PEERS: WebAccessPeers = {
  '@earendil-works/pi-ai': piAi,
  '@earendil-works/pi-ai/compat': piAiCompat,
  '@earendil-works/pi-coding-agent': piCodingAgent,
  typebox,
  undici,
}

function isWebAccessModule(value: unknown): value is WebAccessModule {
  return (
    isObjectValue(value) && 'loadWebAccess' in value && typeof value.loadWebAccess === 'function'
  )
}

export interface WebAccessModuleRuntime {
  /** Loads a CommonJS file by its path. */
  readonly requireFile: (file: string) => unknown
  /** Writes V8's compile cache for what this process compiled so far (src/main/boot.ts). */
  readonly flushCompileCache: () => void
  readonly defer: (work: () => void) => void
}

const NODE_RUNTIME: WebAccessModuleRuntime = {
  requireFile: (file) => {
    const loaded: unknown = createRequire(__filename)(file)
    return loaded
  },
  flushCompileCache: () => {
    nodeModule.flushCompileCache()
  },
  defer: (work) => {
    setImmediate(work)
  },
}

/**
 * Loads the emitted web access module from beside the main bundle and hands it the peer packages.
 * The file is compiled here, long after the boot shim wrote the compile cache, and a Session Host
 * is killed rather than exiting, so its cache entry is written now: without it every Host would
 * compile the file again on its first Run.
 */
export async function loadWebAccessModule(
  file: string = path.join(__dirname, WEB_ACCESS_MODULE_FILE_NAME),
  runtime: WebAccessModuleRuntime = NODE_RUNTIME,
) {
  const loaded = runtime.requireFile(file)
  if (!isWebAccessModule(loaded)) {
    throw new Error(`${file} is not the web access module the main build emits.`)
  }
  runtime.defer(() => {
    try {
      runtime.flushCompileCache()
    } catch {
      // An unwritable cache directory only costs the next launch its compile time.
    }
  })
  return loaded.loadWebAccess(WEB_ACCESS_PEERS)
}
