import { parseSync } from 'vite'
import {
  type AstNode,
  arrayField,
  constantString,
  field,
  identifierName,
  isAstNode,
} from './support/estree'

/**
 * Each preload build entry (`preload.build.rolldownOptions.input` in electron.vite.config.ts) and
 * the modules it may `require()`. A sandboxed preload can require only `electron` (and a few Node
 * modules Electron polyfills, which no preload uses), so each preload is one self-contained file:
 * a shared chunk or a bundled-out package would fail to load in the page. The main window's
 * preload also loads Sentry's namespaced preload when Rolldown leaves it external. The file names
 * match BROWSER_PREVIEW_PICTURE_IN_PICTURE_PRELOAD_FILE_NAME and
 * BROWSER_PREVIEW_PAGE_PRELOAD_FILE_NAME, which the unit test checks.
 */
export const PRELOAD_ALLOWED_REQUIRES: Readonly<Record<string, readonly string[]>> = {
  'index.js': ['electron', '@sentry/electron/preload-namespaced'],
  'browser-preview-picture-in-picture.js': ['electron'],
  'browser-preview-page.js': ['electron'],
}

/** What a `require()` whose specifier is not a constant string, or an `import()`, is listed as. */
const DYNAMIC_REQUIRE = 'require(<expression>)'
const DYNAMIC_IMPORT = 'import(<expression>)'

function loadedModule(node: AstNode) {
  if (node.type === 'ImportExpression') {
    const source = field(node, 'source')
    const specifier = isAstNode(source) ? constantString(source) : undefined
    return specifier === undefined ? DYNAMIC_IMPORT : `import(${specifier})`
  }
  if (node.type !== 'CallExpression') return null
  const callee = field(node, 'callee')
  if (!isAstNode(callee) || identifierName(callee) !== 'require') return null
  const [specifier] = arrayField(node, 'arguments')
  return (isAstNode(specifier) ? constantString(specifier) : undefined) ?? DYNAMIC_REQUIRE
}

/**
 * Every module a CommonJS preload bundle loads, wherever the call sits: a `require()` inside a
 * function still runs in the sandbox when the function does.
 */
export function preloadBundleModules(source: string) {
  const parsed = parseSync('preload.cjs', source, { sourceType: 'script' })
  const syntaxError = parsed.errors[0]
  if (syntaxError) throw new Error(`Could not parse the preload: ${syntaxError.message}`)
  const modules = new Set<string>()
  const pending: unknown[] = [parsed.program]
  while (pending.length > 0) {
    const value = pending.pop()
    if (Array.isArray(value)) {
      const items: readonly unknown[] = value
      pending.push(...items)
      continue
    }
    if (!isAstNode(value)) continue
    const loaded = loadedModule(value)
    if (loaded !== null) modules.add(loaded)
    for (const key of Object.keys(value)) {
      const child: unknown = Reflect.get(value, key)
      if (key !== 'type' && typeof child === 'object' && child !== null) pending.push(child)
    }
  }
  return [...modules].sort()
}

/**
 * Why a preload build is not one self-contained file per entry: a missing entry, any other file
 * in `out/preload` (a shared chunk), or a module an entry loads beyond its allowlist. `files`
 * lists the directory's names; `read` returns an entry's source.
 */
export function preloadBundleFailures(
  files: readonly string[],
  read: (file: string) => string,
  allowed: Readonly<Record<string, readonly string[]>> = PRELOAD_ALLOWED_REQUIRES,
) {
  const failures: string[] = []
  const entries = Object.keys(allowed)
  for (const entry of entries) {
    if (!files.includes(entry)) failures.push(`out/preload/${entry} is missing.`)
  }
  for (const file of files) {
    const entry = file.endsWith('.map') ? file.slice(0, -'.map'.length) : file
    if (!entries.includes(entry)) {
      failures.push(
        `out/preload/${file} is not a preload entry: a sandboxed preload cannot load a shared chunk, ` +
          'so each preload must bundle what it uses.',
      )
    }
  }
  for (const entry of entries.filter((name) => files.includes(name))) {
    const disallowed = preloadBundleModules(read(entry)).filter(
      (specifier) => !(allowed[entry] ?? []).includes(specifier),
    )
    if (disallowed.length > 0) {
      failures.push(
        `out/preload/${entry} loads ${disallowed.join(', ')}; a sandboxed preload can require only ` +
          `${(allowed[entry] ?? []).join(', ')}, so bundle the rest into it.`,
      )
    }
  }
  return failures
}
