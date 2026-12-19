/**
 * The Markdown parser's place in a built app. OpenWaggle parses Markdown in the main process only
 * to find the images and links a Session's messages name (session-resource-markdown-extraction.ts),
 * with remark's parser: `unified`, `remark-parse` and the micromark and mdast packages they bring
 * (about 120 KB and 78 modules, the HTML entity table among them). The main build keeps them out
 * of the main bundle, which the desktop app, the Session Host and every CLI command read and
 * compile at startup, and emits the parser to this file beside it
 * (scripts/vite/file-format-lazy-modules.ts). It is required on the first parse (markdown-parser.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const MARKDOWN_PARSER_MODULE_FILE_NAME = 'markdown-parser-module.js'
