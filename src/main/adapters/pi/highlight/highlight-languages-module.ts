import { isObjectValue } from '@shared/utils/object-shape'
import { platformPath } from '../../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from './highlight-languages-module-file'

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

/**
 * Aliases of Pi's 21 eager languages in highlight.js, so `supportsLanguage()` answers accurately
 * for short names like `ts`, `js`, or `sh` before the lazy highlight.js bundle is loaded.
 */
const EAGER_LANGUAGE_ALIASES = new Map<string, readonly string[]>([
  ['bash', ['sh', 'zsh']],
  ['c', ['h']],
  ['cpp', ['cc', 'c++', 'h++', 'hpp', 'hh', 'hxx', 'cxx']],
  ['csharp', ['cs', 'c#']],
  ['go', ['golang']],
  ['java', ['jsp']],
  ['javascript', ['js', 'jsx', 'mjs', 'cjs']],
  ['kotlin', ['kt', 'kts']],
  ['nix', ['nixos']],
  ['perl', ['pl', 'pm']],
  ['php', ['php3', 'php4', 'php5', 'php6', 'php7', 'php8']],
  ['python', ['py', 'gyp', 'ipython']],
  ['ruby', ['rb', 'gemspec', 'podspec', 'thor', 'irb']],
  ['rust', ['rs']],
  ['typescript', ['ts', 'tsx']],
])

function isHighlightCore(value: unknown): value is HighlightCore {
  return (
    isObjectValue(value) &&
    'registerLanguage' in value &&
    typeof value.registerLanguage === 'function' &&
    'highlight' in value &&
    typeof value.highlight === 'function' &&
    'highlightAuto' in value &&
    typeof value.highlightAuto === 'function' &&
    'getLanguage' in value &&
    typeof value.getLanguage === 'function' &&
    'listLanguages' in value &&
    typeof value.listLanguages === 'function'
  )
}

/**
 * Loads the emitted highlight.js core + full language set from beside the main bundle, writing its
 * V8 compile cache entry off the hot path (main-lazy-module-file.ts).
 */
export function loadHighlightLanguagesModule(
  file: string = platformPath().join(__dirname, HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'highlight.js languages module', is: isHighlightCore },
    runtime,
  )
}

/**
 * Lazy facade for `highlight.js/lib/core.js` in the main bundle. At startup Pi registers its 21
 * eager languages (replaced with an `undefined` placeholder) without loading highlight.js; calls to
 * `getLanguage` and `listLanguages` answer from that eager set until `loadAll()` or `highlight()`
 * loads the full `highlight-languages-module.js` bundle on demand.
 */
export function createLazyHighlightCore(loadReal: () => HighlightCore) {
  let loaded: HighlightCore | null = null
  const eagerNames = new Set<string>()
  const eagerAliases = new Set<string>()
  const customLanguages: (readonly [name: string, language: unknown])[] = []

  function ensureLoaded() {
    if (loaded === null) {
      loaded = loadReal()
      for (const [name, language] of customLanguages) {
        loaded.registerLanguage(name, language)
      }
    }
    return loaded
  }

  const core: HighlightCore = {
    registerLanguage(name, language) {
      if (loaded !== null) {
        if (typeof language === 'function') loaded.registerLanguage(name, language)
        return
      }
      const key = name.toLowerCase()
      eagerNames.add(key)
      for (const alias of EAGER_LANGUAGE_ALIASES.get(key) ?? []) eagerAliases.add(alias)
      if (typeof language === 'function') customLanguages.push([name, language])
    },
    highlight(code, options) {
      return ensureLoaded().highlight(code, options)
    },
    highlightAuto(code, languageSubset) {
      return ensureLoaded().highlightAuto(code, languageSubset)
    },
    getLanguage(name) {
      if (loaded !== null) return loaded.getLanguage(name)
      const key = name.toLowerCase()
      return eagerNames.has(key) || eagerAliases.has(key) ? { name: key } : undefined
    },
    listLanguages() {
      return loaded !== null ? loaded.listLanguages() : [...eagerNames]
    },
  }

  return {
    core,
    loadAll: ensureLoaded,
  }
}

const sharedHighlight = createLazyHighlightCore(() => loadHighlightLanguagesModule())

export const highlightCoreFacade = sharedHighlight.core

export function loadAllHighlightLanguagesCore() {
  return sharedHighlight.loadAll()
}
