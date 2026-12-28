import { isObjectValue } from '@shared/utils/object-shape'
import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'

/**
 * The subset of highlight.js's core API that Pi's `syntax-highlight.js` uses. highlight.js comes
 * with Pi rather than as OpenWaggle's dependency, so the app checks the emitted module's shape at
 * load time instead of importing the package's types.
 */
export interface HighlightCore {
  readonly registerLanguage: (name: string, language: unknown) => void
  readonly highlight: (code: string, options: unknown) => { readonly value: string }
  readonly highlightAuto: (
    code: string,
    languageSubset?: readonly string[],
  ) => { readonly value: string }
  readonly getLanguage: (name: string) => unknown
  readonly listLanguages: () => readonly string[]
}

/** A highlight.js grammar definition: the core calls it when the language is registered. */
type HighlightLanguageDefinition = (core: HighlightCore) => unknown

/**
 * What highlight-languages-module.js exports (highlight-languages-module-entry.ts): the core, with
 * nothing registered, and every language definition of highlight.js's `lib/index.js` by name.
 */
export interface HighlightLanguagesModule {
  readonly core: HighlightCore
  readonly languages: Readonly<Partial<Record<string, HighlightLanguageDefinition>>>
}

/**
 * Aliases of Pi's 21 eager languages in highlight.js, so `supportsLanguage()` answers for short
 * names like `ts`, `js` or `sh` before the file is loaded. Reading them from the grammars would
 * load the file, so `scripts/__tests__/highlight-languages-lazy-module.unit.test.ts` reads the
 * grammars of the languages Pi imports and fails when this table differs from theirs.
 */
export const EAGER_LANGUAGE_ALIASES: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries({
    bash: ['sh', 'zsh'],
    c: ['h'],
    cpp: ['cc', 'c++', 'h++', 'hpp', 'hh', 'hxx', 'cxx'],
    csharp: ['cs', 'c#'],
    go: ['golang'],
    java: ['jsp'],
    javascript: ['js', 'jsx', 'mjs', 'cjs'],
    kotlin: ['kt', 'kts'],
    nix: ['nixos'],
    perl: ['pl', 'pm'],
    php: ['php3', 'php4', 'php5', 'php6', 'php7', 'php8'],
    python: ['py', 'gyp', 'ipython'],
    ruby: ['rb', 'gemspec', 'podspec', 'thor', 'irb'],
    rust: ['rs'],
    typescript: ['ts', 'tsx'],
  }),
)

const HIGHLIGHT_CORE_METHODS = [
  'registerLanguage',
  'highlight',
  'highlightAuto',
  'getLanguage',
  'listLanguages',
] as const

function isHighlightCore(value: unknown): value is HighlightCore {
  return (
    isObjectValue(value) &&
    HIGHLIGHT_CORE_METHODS.every((method) => typeof Reflect.get(value, method) === 'function')
  )
}

function isHighlightLanguagesModule(value: unknown): value is HighlightLanguagesModule {
  return (
    isObjectValue(value) &&
    'core' in value &&
    isHighlightCore(value.core) &&
    'languages' in value &&
    isObjectValue(value.languages) &&
    Object.values(value.languages).every((definition) => typeof definition === 'function')
  )
}

/**
 * Loads the emitted highlight.js core and language definitions from beside the main bundle,
 * writing its V8 compile cache entry off the hot path (main-lazy-module-file.ts).
 */
export function loadHighlightLanguagesModule(
  file: string = platformPath().join(__dirname, HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'highlight.js languages module', is: isHighlightLanguagesModule },
    runtime,
  )
}

/**
 * Registers a language on the loaded core: Pi's placeholder (undefined) stands for the grammar the
 * file holds under the name Pi registers. highlight.js registers a plain-text stand-in for a name
 * the file lacks and logs it, as it does for any grammar that fails.
 */
function registerOn(module: HighlightLanguagesModule, name: string, language: unknown) {
  module.core.registerLanguage(name, language ?? module.languages[name])
}

/**
 * The code as highlight.js writes text it marks nothing in, escaped as HTML, which Pi decodes back
 * to the code.
 */
function plainResult(code: string) {
  return {
    value: code.replace(/[&<>"']/gu, (character) => `&#${String(character.charCodeAt(0))};`),
  }
}

/**
 * Lazy facade for `highlight.js/lib/core.js` in the main bundle. Pi registers its 21 eager
 * languages with a placeholder (highlight-eager-language.ts) when its syntax highlighting module
 * loads; the facade records them and answers `getLanguage` and `listLanguages` from them without
 * loading highlight.js. The first `highlight()` or `highlightAuto()` loads
 * `highlight-languages-module.js` and registers exactly what was registered, in its order, so the
 * core holds the 21 languages it holds with the package itself. `loadAll()`, Pi's
 * `loadAllHighlightLanguages()`, registers every language of `lib/index.js` as that file does.
 *
 * A file that does not load is not loaded again (its loader logs the failure once): the facade then
 * knows no language, and highlighting returns the code unmarked, as Pi shows code in a language it
 * does not know.
 */
export function createLazyHighlightCore(loadModule: () => HighlightLanguagesModule) {
  const registrations: (readonly [name: string, language: unknown])[] = []
  const names = new Set<string>()
  const aliases = new Map<string, string>()
  /** Undefined until the first highlight, then the loaded file, or null when it did not load. */
  let module: HighlightLanguagesModule | null | undefined
  let allRegistered = false

  function load() {
    if (module !== undefined) return module
    try {
      const loaded = loadModule()
      for (const [name, language] of registrations) registerOn(loaded, name, language)
      module = loaded
    } catch {
      module = null
    }
    return module
  }

  const core: HighlightCore = {
    registerLanguage(name, language) {
      if (module !== undefined) {
        if (module) registerOn(module, name, language)
        return
      }
      registrations.push([name, language])
      names.add(name)
      if (language !== undefined) return
      for (const alias of EAGER_LANGUAGE_ALIASES.get(name) ?? []) aliases.set(alias, name)
    },
    highlight: (code, options) => load()?.core.highlight(code, options) ?? plainResult(code),
    highlightAuto: (code, languageSubset) =>
      load()?.core.highlightAuto(code, languageSubset) ?? plainResult(code),
    getLanguage(name) {
      if (module !== undefined) return module?.core.getLanguage(name)
      const key = name.toLowerCase()
      const language = names.has(key) ? key : aliases.get(key)
      return language === undefined ? undefined : { name: language }
    },
    listLanguages: () => (module === undefined ? [...names] : (module?.core.listLanguages() ?? [])),
  }

  function loadAll() {
    const loaded = load()
    if (loaded && !allRegistered) {
      allRegistered = true
      for (const [name, definition] of Object.entries(loaded.languages)) {
        loaded.core.registerLanguage(name, definition)
      }
    }
    return core
  }

  return { core, loadAll }
}

const sharedHighlight = createLazyHighlightCore(() => loadHighlightLanguagesModule())

export const highlightCoreFacade = sharedHighlight.core

export function loadAllHighlightLanguagesCore() {
  return sharedHighlight.loadAll()
}
