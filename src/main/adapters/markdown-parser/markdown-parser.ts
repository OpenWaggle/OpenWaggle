import { isObjectValue } from '@shared/utils/object-shape'
import { platformPath } from '../../platform/platform-services'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../utils/main-lazy-module-file'
import { parseMarkdown as parseMarkdownUnbuilt } from './markdown-parser-module-entry'
import { MARKDOWN_PARSER_MODULE_FILE_NAME } from '../../utils/main-lazy-module-file-names'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/** What the emitted file exports (markdown-parser-module-entry.ts). */
export interface MarkdownParserModule {
  readonly parseMarkdown: typeof parseMarkdownUnbuilt
}

function isMarkdownParserModule(value: unknown): value is MarkdownParserModule {
  return (
    isObjectValue(value) && 'parseMarkdown' in value && typeof value.parseMarkdown === 'function'
  )
}

/**
 * Loads the emitted Markdown parser module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns it.
 */
export function loadMarkdownParserModule(
  file: string = platformPath().join(__dirname, MARKDOWN_PARSER_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'Markdown parser module', is: isMarkdownParserModule },
    runtime,
  )
}

let loaded: MarkdownParserModule | undefined

function markdownParserModule() {
  // A built app requires the file beside the main bundle on the first parse
  // (main-lazy-module-file-names.ts): the build sets `__OW_MAIN_LAZY_MODULES__`, so the unbuilt
  // branch and, with it, the entry and remark leave the main bundle. Anything else that runs this
  // source, such as a test, parses with the entry's own code.
  loaded ??=
    typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
      ? { parseMarkdown: parseMarkdownUnbuilt }
      : loadMarkdownParserModule()
  return loaded
}

/**
 * The mdast tree of `text`. Synchronous like the resource extraction that calls it: the parser's
 * file is required, not imported, on the first call. A load that fails throws and is tried again on
 * the next call.
 */
export function parseMarkdown(text: string) {
  return markdownParserModule().parseMarkdown(text)
}
