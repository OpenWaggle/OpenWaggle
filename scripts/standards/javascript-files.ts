/**
 * The repository holds no JavaScript, only TypeScript (`.ts`, `.tsx`, `.mts`, `.cts`): maintainer
 * decision on #537 (.agents/standards.md, Tooling and style). Three rules:
 *
 * - A file named as JavaScript: `.js`, `.cjs`, `.mjs`, `.jsx`, or one disguised as an asset with a
 *   text suffix after it (`host-runtime.js.raw`, `probe.mjs.txt`).
 * - JavaScript imported as text (`import source from './x.js?raw'`), which ships source that no
 *   type check reads and that something must then run from the string.
 * - A file that is not TypeScript by name (extensionless included) whose shebang runs `node`,
 *   `nodejs`, `bun` or `deno`: those run it as JavaScript. A `tsx` or `ts-node` shebang runs
 *   TypeScript and passes.
 *
 * All read the repository's file list (`git ls-files`, untracked files included, ignored ones
 * not), which never lists an installed node_modules, so a tracked file under a folder named
 * node_modules is ours and is checked like any other. The import rule is a text match over the file
 * with its comments removed, anchored to `from` or `import`, so it is best effort: a JavaScript
 * file read with fs and run is the code-from-strings rule's business
 * (scripts/standards/code-from-strings.ts).
 */
import { withoutCommentLines } from './comment-stripping'

const JAVASCRIPT_FILE = /\.(?:[cm]?js|jsx)(?:\.(?:raw|txt|text|src|tmpl|template|inline|in))?$/iu
const CODE_FILE = /\.(?:[cm]?[jt]sx?|astro|vue|svelte)$/u
/** `from '….js?raw'`, `import '….js?raw'`, `import('….js?raw')`. */
const JAVASCRIPT_TEXT_IMPORT =
  /\b(?:from|import)\s*\(?\s*["'`]([^"'`\s]+\.(?:[cm]?js|jsx)\?(?:raw|inline)\b[^"'`\s]*)["'`]/gu

const TYPESCRIPT_FILE = /\.[cm]?tsx?$/u
/** A shebang that runs the file as JavaScript: `#!/usr/bin/env node`, `#!/usr/local/bin/bun`. */
const JAVASCRIPT_SHEBANG = /^#!\s*\S*?(?:\/|\benv\s+(?:-\S+\s+)*)(?:node|nodejs|bun|deno)(?:\s|$)/u
const WRITE_TYPESCRIPT =
  'Write it in TypeScript (.ts, .tsx, .mts or .cts): the repository holds no JavaScript. Code that runs in another process, thread or page is a typed module the build emits and starts by path (.agents/standards.md, Electron runtime).'

function normalize(file: string) {
  return file.replaceAll('\\', '/')
}

/** A file named as JavaScript. */
export function collectJavaScriptFileViolations(file: string) {
  const normalized = normalize(file)
  if (!JAVASCRIPT_FILE.test(normalized)) return []
  return [{ file: normalized, message: `A JavaScript file. ${WRITE_TYPESCRIPT}` }]
}

/** JavaScript imported as text: `import x from './runtime.js?raw'`. */
export function collectJavaScriptTextImportViolations(file: string, contents: string) {
  const normalized = normalize(file)
  if (!CODE_FILE.test(normalized)) return []
  const source = withoutCommentLines(contents, normalized)
  return [...source.matchAll(JAVASCRIPT_TEXT_IMPORT)].map((match) => ({
    file: normalized,
    message: `JavaScript imported as text (?raw). ${WRITE_TYPESCRIPT}`,
    detail: match[1] ?? match[0],
  }))
}

/** A file node, bun or deno runs as JavaScript by its shebang: `#!/usr/bin/env node`. */
export function collectJavaScriptShebangViolations(file: string, contents: string) {
  const normalized = normalize(file)
  if (TYPESCRIPT_FILE.test(normalized) || JAVASCRIPT_FILE.test(normalized)) return []
  if (!JAVASCRIPT_SHEBANG.test(contents)) return []
  return [
    {
      file: normalized,
      message: `A file whose shebang runs it as JavaScript (node, bun or deno). ${WRITE_TYPESCRIPT}`,
      detail: (contents.split('\n', 1)[0] ?? '').trim(),
    },
  ]
}
