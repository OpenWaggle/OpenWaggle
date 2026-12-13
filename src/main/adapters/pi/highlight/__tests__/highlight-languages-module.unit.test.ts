import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import { registerAllHighlightLanguages } from '../highlight-languages-module'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../highlight-languages-module-file'

const EMITTED_FILE = '/app/out/main/highlight-languages-module.js'

function highlightCore() {
  return { registerLanguage: vi.fn((_name: string, _language: unknown) => undefined) }
}

function runtime(exports?: unknown) {
  const deferred: (() => void)[] = []
  const handed: unknown[] = []
  const requireFile = vi.fn(
    (_file: string) =>
      exports ?? {
        registerHighlightLanguages: (core: unknown) => {
          handed.push(core)
        },
      },
  )
  const flushCompileCache = vi.fn(() => undefined)
  return {
    deferred,
    handed,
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

describe('registering the emitted highlight.js languages', () => {
  it('requires the file beside the main bundle and hands it the core to register them on', () => {
    const node = runtime()
    const core = highlightCore()

    registerAllHighlightLanguages(core, undefined, node.runtime)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
    // The core Pi registered its eager languages on, not one of the file's own.
    expect(node.handed).toEqual([core])
  })

  it.each([
    ['no registerHighlightLanguages', { registerLanguage: () => undefined }],
    ['a registerHighlightLanguages that is not a function', { registerHighlightLanguages: {} }],
    ['no exports object', () => undefined],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() =>
      registerAllHighlightLanguages(highlightCore(), EMITTED_FILE, node.runtime),
    ).toThrow(`${EMITTED_FILE} is not the highlight.js languages module the main build emits.`)
    expect(node.deferred).toEqual([])
  })

  // The main build resolves the core by Pi's own import of it; a module namespace in its place
  // would leave every language unregistered without an error from the file.
  it('refuses a core that cannot register a language, before it loads the file', () => {
    const node = runtime()

    expect(() =>
      registerAllHighlightLanguages({ default: highlightCore() }, EMITTED_FILE, node.runtime),
    ).toThrow('highlight.js/lib/core.js did not resolve to the highlight.js core')
    expect(node.requireFile).not.toHaveBeenCalled()
  })

  // A Session Host is killed, never exits: without this write it would compile the file on every
  // load of the full language set.
  it('writes the compile cache after the load, off the path of the import that asked', () => {
    const node = runtime()

    registerAllHighlightLanguages(highlightCore(), EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})
