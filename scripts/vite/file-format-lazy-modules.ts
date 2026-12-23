import path from 'node:path'
import type { Plugin } from 'vite'
import { JSZIP_MODULE_FILE_NAME } from '../../src/main/adapters/jszip/jszip-module-file'
import { MARKDOWN_PARSER_MODULE_FILE_NAME } from '../../src/main/adapters/markdown-parser/markdown-parser-module-file'
import { PLIST_MODULE_FILE_NAME } from '../../src/main/adapters/plist/plist-module-file'
import { TOML_MODULE_FILE_NAME } from '../../src/main/adapters/toml/toml-module-file'
import { YAUZL_MODULE_FILE_NAME } from '../../src/main/adapters/yauzl/yauzl-module-file'
import type { MainLazyModule } from './main-lazy-modules'

const PLIST_XMLBUILDER_STAND_IN_ID = '\0openwaggle-plist-xmlbuilder-stand-in'

/**
 * OpenWaggle calls `plist.parse` only, never `plist.build`, so `xmlbuilder` (~59 KB) is replaced
 * with a throwing stand-in when building `plist-module.js`.
 */
const PLIST_XMLBUILDER_STAND_IN_SOURCE = `function unavailable() {
  throw new Error("plist's XML builder is not in OpenWaggle's build; OpenWaggle only parses plists.")
}
module.exports = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : unavailable) })
`

function plistXmlBuilderStandInPlugin() {
  return {
    name: 'openwaggle:plist-xmlbuilder-stand-in',
    enforce: 'pre',
    resolveId: {
      order: 'pre',
      handler(source) {
        return source === 'xmlbuilder' ? PLIST_XMLBUILDER_STAND_IN_ID : null
      },
    },
    load(id) {
      return id === PLIST_XMLBUILDER_STAND_IN_ID
        ? { code: PLIST_XMLBUILDER_STAND_IN_SOURCE, moduleType: 'js' }
        : null
    },
  } satisfies Plugin
}

/**
 * File format packages, as main lazy modules (`MainLazyModule` in main-lazy-modules.ts). Only
 * OpenWaggle's own code imports them, and only when a person imports syntax resources or a Codex
 * config, exports a Session bundle, attaches an Office document or installs an MCP bundle, when a
 * project's Cargo or Hatch tasks are listed, or when a Session's messages are searched for images
 * and links. The code that needs one calls a typed loader, which
 * requires the file in a built app and uses the package anywhere else (`__OW_MAIN_LAZY_MODULES__`).
 */

/** The plist parser (src/main/adapters/plist/plist-module-file.ts) with the XML parser it brings. */
export const PLIST_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/plist/plist-module-entry.ts'),
  fileName: PLIST_MODULE_FILE_NAME,
  external: [],
  owns: ['plist', '@xmldom/xmldom', 'xmlbuilder'],
  plugins: [plistXmlBuilderStandInPlugin()],
}

/** JSZip (src/main/adapters/jszip/jszip-module-file.ts) with the deflate and promise packages only it brings. */
export const JSZIP_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/jszip/jszip-module-entry.ts'),
  fileName: JSZIP_MODULE_FILE_NAME,
  external: [],
  owns: ['jszip', 'pako', 'lie', 'immediate', 'setimmediate'],
}

/**
 * remark's Markdown parser (src/main/adapters/markdown-parser/markdown-parser-module-file.ts) with
 * the micromark and mdast packages it brings. The renderer bundles its own copy.
 */
export const MARKDOWN_PARSER_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/markdown-parser/markdown-parser-module-entry.ts'),
  fileName: MARKDOWN_PARSER_MODULE_FILE_NAME,
  external: [],
  owns: [
    'unified',
    'remark-parse',
    'mdast-util-from-markdown',
    'micromark',
    'micromark-core-commonmark',
    'character-entities',
  ],
}

/** yauzl (src/main/adapters/yauzl/yauzl-module-file.ts), for Office attachments and MCP bundles. */
export const YAUZL_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/yauzl/yauzl-module-entry.ts'),
  fileName: YAUZL_MODULE_FILE_NAME,
  external: [],
  owns: ['yauzl', 'pend'],
}

/** smol-toml (src/main/adapters/toml/toml-module-file.ts), for Cargo, Hatch and Codex config files. */
export const TOML_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/adapters/toml/toml-module-entry.ts'),
  fileName: TOML_MODULE_FILE_NAME,
  external: [],
  owns: ['smol-toml'],
}

export const FILE_FORMAT_LAZY_MODULES: readonly MainLazyModule[] = [
  PLIST_LAZY_MODULE,
  JSZIP_LAZY_MODULE,
  MARKDOWN_PARSER_LAZY_MODULE,
  YAUZL_LAZY_MODULE,
  TOML_LAZY_MODULE,
]
