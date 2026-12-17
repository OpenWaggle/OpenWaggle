import { platformPath } from '../../../platform/platform-services'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import type {
  HighlightLanguageRegistry,
  HighlightLanguagesModule,
} from './highlight-languages-module-contract'
import { HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME } from './highlight-languages-module-file'

function isHighlightLanguagesModule(value: unknown): value is HighlightLanguagesModule {
  return (
    isObjectValue(value) &&
    'registerHighlightLanguages' in value &&
    typeof value.registerHighlightLanguages === 'function'
  )
}

function isHighlightLanguageRegistry(value: unknown): value is HighlightLanguageRegistry {
  return (
    isObjectValue(value) &&
    'registerLanguage' in value &&
    typeof value.registerLanguage === 'function'
  )
}

/**
 * Loads the emitted highlight.js languages module from beside the main bundle, writing its compile
 * cache entry after the load (main-lazy-module-file.ts), and registers every language it holds on
 * `core`: the main bundle's highlight.js core, on which Pi registered its eager languages and with
 * which it highlights, so `highlight` and `supportsLanguage` know them all from then on.
 */
export function registerAllHighlightLanguages(
  core: unknown,
  file: string = platformPath().join(__dirname, HIGHLIGHT_LANGUAGES_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  if (!isHighlightLanguageRegistry(core)) {
    throw new Error(
      'highlight.js/lib/core.js did not resolve to the highlight.js core Pi highlights with.',
    )
  }
  requireMainLazyModuleFile(
    file,
    { name: 'highlight.js languages module', is: isHighlightLanguagesModule },
    runtime,
  ).registerHighlightLanguages(core)
}
