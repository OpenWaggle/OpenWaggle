import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MainLazyModuleFileRuntime } from '../../../../utils/main-lazy-module-file'
import {
  createLazyHighlightCore,
  type HighlightCore,
  type HighlightLanguagesModule,
  loadHighlightLanguagesModule,
} from '../highlight-languages-module'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../../../utils/main-lazy-module-file-names'

const EMITTED_FILE = '/app/out/main/highlight-languages-module.js'

/** A core that registers as highlight.js does: it calls the definition and keeps its aliases. */
function fakeHighlightCore() {
  const languages = new Map<string, unknown>()
  const aliases = new Map<string, string>()
  const core = {
    registerLanguage: vi.fn((name: string, language: unknown) => {
      if (typeof language !== 'function') throw new TypeError(`${name} has no definition`)
      const grammar: unknown = language(core)
      languages.set(name, grammar)
      const declared: unknown =
        typeof grammar === 'object' && grammar !== null ? Reflect.get(grammar, 'aliases') : []
      for (const alias of Array.isArray(declared) ? declared : []) aliases.set(String(alias), name)
    }),
    highlight: vi.fn((code: string, options: unknown) => ({
      value: `highlighted:${code}:${JSON.stringify(options)}`,
    })),
    highlightAuto: vi.fn((code: string, subset?: readonly string[]) => ({
      value: `auto:${code}:${String(subset)}`,
    })),
    getLanguage: vi.fn((name: string) => {
      const key = name.toLowerCase()
      return languages.get(key) ?? languages.get(aliases.get(key) ?? '')
    }),
    listLanguages: vi.fn(() => [...languages.keys()]),
  } satisfies HighlightCore
  return core
}

const grammar =
  (aliases: readonly string[] = []) =>
  () => ({ aliases })

/** The emitted file: an empty core and the definitions of `lib/index.js`, in its order. */
function fakeLanguagesModule() {
  return {
    core: fakeHighlightCore(),
    languages: {
      bash: grammar(['sh', 'zsh']),
      haskell: grammar(['hs']),
      ini: grammar(['toml']),
      typescript: grammar(['ts', 'tsx']),
    },
  } satisfies HighlightLanguagesModule
}

function runtime(exports?: unknown) {
  const deferred: (() => void)[] = []
  const module = fakeLanguagesModule()
  const requireFile = vi.fn((_file: string) => exports ?? module)
  const flushCompileCache = vi.fn(() => undefined)
  return {
    module,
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
  it('requires the file beside the main bundle and returns its core and definitions', () => {
    const node = runtime()

    const loaded = loadHighlightLanguagesModule(undefined, node.runtime)

    const [file] = node.requireFile.mock.calls[0] ?? []
    expect(path.basename(String(file))).toBe(HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME)
    expect(path.isAbsolute(String(file))).toBe(true)
    expect(loaded).toBe(node.module)
  })

  it.each([
    ['a core missing highlight', { core: { registerLanguage: () => undefined }, languages: {} }],
    [
      'a core whose highlight is no function',
      { core: { ...fakeHighlightCore(), highlight: 'no' } },
    ],
    ['no language definitions', { core: fakeHighlightCore() }],
    ['a definition that is no function', { core: fakeHighlightCore(), languages: { c: 'c' } }],
    ['the core alone, as lib/index.js exports it', fakeHighlightCore()],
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
  /** A facade on which Pi registered `names` with its placeholder, as its module does at startup. */
  function facadeWithEager(names: readonly string[], loadModule?: () => HighlightLanguagesModule) {
    const module = fakeLanguagesModule()
    const load = vi.fn(loadModule ?? (() => module))
    const facade = createLazyHighlightCore(load)
    for (const name of names) facade.core.registerLanguage(name, undefined)
    return { ...facade, module, load }
  }

  it('answers for the languages Pi registered and their aliases without loading the file', () => {
    const { core, load } = facadeWithEager(['typescript', 'bash'])

    expect(core.listLanguages()).toEqual(['typescript', 'bash'])
    expect(core.getLanguage('typescript')).toEqual({ name: 'typescript' })
    expect(core.getLanguage('ts')).toEqual({ name: 'typescript' })
    expect(core.getLanguage('SH')).toEqual({ name: 'bash' })
    expect(core.getLanguage('haskell')).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
  })

  // Regression: the first highlight registered all 191 languages, so a language Pi had not loaded
  // became supported and highlighting changed before loadAllHighlightLanguages().
  it('registers only what was registered, in order, on the first highlight()', () => {
    const { core, module, load } = facadeWithEager(['typescript', 'bash'])

    const result = core.highlight('const x = 1', { language: 'typescript' })

    expect(load).toHaveBeenCalledTimes(1)
    expect(module.core.registerLanguage.mock.calls).toEqual([
      ['typescript', module.languages.typescript],
      ['bash', module.languages.bash],
    ])
    expect(result.value).toBe('highlighted:const x = 1:{"language":"typescript"}')
    expect(core.listLanguages()).toEqual(['typescript', 'bash'])
    expect(core.getLanguage('ts')).toBeDefined()
    expect(core.getLanguage('haskell')).toBeUndefined()
    expect(core.getLanguage('ini')).toBeUndefined()
  })

  it('loads on highlightAuto() and hands it the language subset', () => {
    const { core, module } = facadeWithEager(['bash'])

    expect(core.highlightAuto('echo', ['bash']).value).toBe('auto:echo:bash')
    expect(module.core.highlightAuto).toHaveBeenCalledWith('echo', ['bash'])
    expect(core.listLanguages()).toEqual(['bash'])
  })

  it('registers a custom grammar where it was registered among the placeholders', () => {
    const { core, module } = facadeWithEager(['typescript'])
    const custom = grammar(['cst'])
    core.registerLanguage('custom', custom)
    core.registerLanguage('bash', undefined)

    core.highlight('x', { language: 'custom' })

    expect(module.core.registerLanguage.mock.calls).toEqual([
      ['typescript', module.languages.typescript],
      ['custom', custom],
      ['bash', module.languages.bash],
    ])
  })

  it('registers on the real core once the file is loaded', () => {
    const { core, module } = facadeWithEager(['typescript'])
    core.highlight('x', { language: 'typescript' })
    const custom = grammar(['cst'])

    core.registerLanguage('custom', custom)
    core.registerLanguage('haskell', undefined)

    expect(module.core.registerLanguage).toHaveBeenCalledWith('custom', custom)
    expect(module.core.registerLanguage).toHaveBeenCalledWith('haskell', module.languages.haskell)
    expect(core.getLanguage('cst')).toBeDefined()
    expect(core.getLanguage('hs')).toBeDefined()
  })

  it('registers every language of lib/index.js once on loadAll(), after the ones Pi registered', () => {
    const { core, module, load, loadAll } = facadeWithEager(['typescript', 'bash'])

    expect(loadAll()).toBe(core)
    loadAll()

    expect(load).toHaveBeenCalledTimes(1)
    expect(module.core.registerLanguage.mock.calls.map(([name]) => name)).toEqual([
      'typescript',
      'bash',
      'bash',
      'haskell',
      'ini',
      'typescript',
    ])
    expect(core.listLanguages()).toEqual(['typescript', 'bash', 'haskell', 'ini'])
    expect(core.getLanguage('hs')).toBeDefined()
  })

  // Its loader logs the failure; loading it again on every highlight would log it each time.
  it('shows the code unmarked and knows no language when the file does not load, loading it once', () => {
    const { core, load, loadAll } = facadeWithEager(['typescript'], () => {
      throw new Error('missing file')
    })

    expect(core.highlight('a < b && "c"', { language: 'typescript' })).toEqual({
      value: 'a &#60; b &#38;&#38; &#34;c&#34;',
    })
    expect(core.highlightAuto("it's").value).toBe('it&#39;s')
    expect(loadAll()).toBe(core)
    core.registerLanguage('bash', undefined)

    expect(load).toHaveBeenCalledTimes(1)
    expect(core.getLanguage('typescript')).toBeUndefined()
    expect(core.listLanguages()).toEqual([])
  })
})
