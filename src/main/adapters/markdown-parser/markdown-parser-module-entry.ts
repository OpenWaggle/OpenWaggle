import remarkParse from 'remark-parse'
import { unified } from 'unified'

/**
 * The entry the main build emits markdown-parser-module.js from (markdown-parser-module-file.ts).
 * It does nothing when loaded: the parser is made on the first parse, so the main build can drop
 * this module from the main bundle (markdown-parser.ts imports it only for code that runs unbuilt).
 */
function createParser() {
  return unified().use(remarkParse)
}

let parser: ReturnType<typeof createParser> | undefined

/**
 * The mdast tree of `text`, as remark parses CommonMark. It is unchecked: the resource extraction
 * walks it as plain objects and narrows each member it reads.
 */
export function parseMarkdown(text: string) {
  parser ??= createParser()
  const tree: unknown = parser.parse(text)
  return tree
}
