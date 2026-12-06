import nodeModule, { createRequire } from 'node:module'
import { createLogger } from '../logger'

const logger = createLogger('main-lazy-module')

/** How the main bundle loads a lazy module file: with Node, or with a test's stand-ins. */
export interface MainLazyModuleFileRuntime {
  /** Loads a CommonJS file by its path. */
  readonly requireFile: (file: string) => unknown
  /** Writes V8's compile cache for what this process compiled so far (src/main/boot.ts). */
  readonly flushCompileCache: () => void
  readonly defer: (work: () => void) => void
}

export const NODE_MAIN_LAZY_MODULE_FILE_RUNTIME: MainLazyModuleFileRuntime = {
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

/** What a lazy module file must export, and its name for the error when it does not. */
export interface MainLazyModuleExports<Exports> {
  readonly name: string
  readonly is: (exports: unknown) => exports is Exports
}

function requireExpected<Exports>(
  file: string,
  expected: MainLazyModuleExports<Exports>,
  runtime: MainLazyModuleFileRuntime,
) {
  const loaded = runtime.requireFile(file)
  if (!expected.is(loaded)) {
    throw new Error(`${file} is not the ${expected.name} the main build emits.`)
  }
  return loaded
}

/**
 * Requires a file the main build emits beside the main bundle (scripts/vite/main-lazy-modules.ts)
 * by its full path, and returns its exports once `expected` accepts them. The file is compiled
 * here, long after the boot shim wrote the compile cache, and a Session Host is killed rather
 * than exiting, so its cache entry is written once the caller's work is done: without it every
 * Host would compile the file again the first time it needs it.
 *
 * A file that cannot be loaded is logged here: what asked for it is often Pi or the web search
 * fork, which turn the failure into a request's error text or fall back, and log nothing.
 */
export function requireMainLazyModuleFile<Exports>(
  file: string,
  expected: MainLazyModuleExports<Exports>,
  runtime: MainLazyModuleFileRuntime,
) {
  let loaded: Exports
  try {
    loaded = requireExpected(file, expected, runtime)
  } catch (error) {
    logger.warn(`Could not load the ${expected.name}`, {
      file,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
  runtime.defer(() => {
    try {
      runtime.flushCompileCache()
    } catch {
      // An unwritable cache directory only costs the next launch its compile time.
    }
  })
  return loaded
}
