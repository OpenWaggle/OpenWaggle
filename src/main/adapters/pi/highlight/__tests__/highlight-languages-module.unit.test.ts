import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import {
  createLazyHighlightCore,
  type HighlightCore,
  loadHighlightLanguagesModule,
} from '../highlight-languages-module'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../highlight-languages-module-file'

const EMITTED_FILE = '/app/out/main/highlight-languages-module.js'

function fakeHighlightCore(languages: readonly string[] = ['typescript', 'haskell']) {
  const registered = new Set(languages)
  return {
    registerLanguage: vi.fn((name: string) => {
      registered.add(name)
    }),
    highlight: vi.fn((code: string, options: unknown) => ({
      value: `highlighted:${code}:${JSON.stringify(options)}`,
    })),
    highlightAuto: vi.fn((code: string) => ({ value: `auto:${code}` })),
    getLanguage: vi.fn((name: string) => (registered.has(name) ? { name } : undefined)),
    listLanguages: vi.fn(() => [...registered]),
  } satisfies HighlightCore
}

function runtime(exports?: unknown) {
  const deferred: (() => void)[] = []
  const core = fakeHighlightCore()
  const requireFile = vi.fn((_file: string) => exports ?? core)
  const flushCompileCache = vi.fn(() => undefined)
  return {
    core,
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

describe('loading the emitted highlight.js languages module', () => {
  it('requires the file beside the main bundle and returns its highlight core', () => {
    const node = runtime()

    const loaded = loadHighlightLanguagesModule(undefined, node.runtime)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
    expect(loaded).toBe(node.core)
  })

  it.each([
    ['missing highlight', { registerLanguage: () => undefined }],
    ['highlight is not a function', { ...fakeHighlightCore(), highlight: 'no' }],
    ['no exports object', () => undefined],
  ])('refuses a file with %s', (_shape, exports) => {
    const node = runtime(exports)

    expect(() => loadHighlightLanguagesModule(EMITTED_FILE, node.runtime)).toThrow(
      `${EMITTED_FILE} is not the highlight.js languages module the main build emits.`,
    )
    expect(node.deferred).toEqual([])
  })

  // A Session Host is killed, never exits: without this write it would compile the file on every
  // load of the highlight.js bundle.
  it('writes the compile cache after the load, off the path of the import that asked', () => {
    const node = runtime()

    loadHighlightLanguagesModule(EMITTED_FILE, node.runtime)

    expect(node.flushCompileCache).not.toHaveBeenCalled()
    for (const work of node.deferred) work()
    expect(node.flushCompileCache).toHaveBeenCalledTimes(1)
  })
})

describe('the lazy highlight.js core facade', () => {
  it('tracks eager language names and aliases before loading the real bundle', () => {
    const real = fakeHighlightCore(['typescript', 'bash', 'haskell'])
    const loadReal = vi.fn(() => real)
    const facade = createLazyHighlightCore(loadReal)

    facade.core.registerLanguage('typescript', undefined)
    facade.core.registerLanguage('bash', undefined)

    expect(loadReal).not.toHaveBeenCalled()
    expect(facade.core.listLanguages()).toEqual(['typescript', 'bash'])
    expect(facade.core.getLanguage('typescript')).toBeDefined()
    expect(facade.core.getLanguage('ts')).toBeDefined()
    expect(facade.core.getLanguage('SH')).toBeDefined()
    expect(facade.core.getLanguage('haskell')).toBeUndefined()

    facade.loadAll()

    expect(loadReal).toHaveBeenCalledTimes(1)
    expect(facade.core.getLanguage('haskell')).toBeDefined()
    expect(facade.core.listLanguages()).toEqual(['typescript', 'bash', 'haskell'])
  })

  it('loads on demand on first highlight() and replays custom language registrations', () => {
    const real = fakeHighlightCore(['typescript'])
    const loadReal = vi.fn(() => real)
    const facade = createLazyHighlightCore(loadReal)
    const customLang = () => ({ name: 'Custom' })

    facade.core.registerLanguage('typescript', undefined)
    facade.core.registerLanguage('custom', customLang)

    const result = facade.core.highlight('const x = 1', { language: 'typescript' })

    expect(loadReal).toHaveBeenCalledTimes(1)
    expect(real.registerLanguage).toHaveBeenCalledTimes(1)
    expect(real.registerLanguage).toHaveBeenCalledWith('custom', customLang)
    expect(result.value).toContain('highlighted:const x = 1')
  })
})
