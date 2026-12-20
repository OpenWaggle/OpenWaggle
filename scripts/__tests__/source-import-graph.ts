import fs from 'node:fs'
import path from 'node:path'

/**
 * The run-time import graph of the repository's TypeScript sources, for tests that check what a
 * process entry loads. Type-only imports load nothing, and an import named in a comment neither.
 */
export const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..', '..')
export const SOURCE_EXTENSIONS = ['.ts', '.mts', '.tsx']
const IMPORT_PATTERN =
  /(?:^|[;\s])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gu
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/u

export function filesUnder(directory: string, extensions: readonly string[]): string[] {
  if (!fs.existsSync(directory)) return []
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist'
        ? []
        : filesUnder(file, extensions)
    }
    return extensions.includes(path.extname(entry.name)) ? [file] : []
  })
}

/** The source without its comment lines, so an import named in a comment loads nothing. */
export function codeLines(text: string) {
  return text.split('\n').filter((line) => !COMMENT_LINE.test(line))
}

function resolveImport(from: string, specifier: string) {
  const base = specifier.startsWith('@shared/')
    ? path.join(REPOSITORY_ROOT, 'src', 'shared', specifier.slice('@shared/'.length))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null
  if (base === null) return null
  const withoutJs = base.replace(/\.m?js$/u, '')
  const candidates = [
    base,
    ...SOURCE_EXTENSIONS.map((extension) => `${withoutJs}${extension}`),
    path.join(base, 'index.ts'),
  ]
  return candidates.find((candidate) => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile())
}

/** The run-time imports of a file: package names as written, repository files resolved. */
export function runtimeImports(text: string, from: string) {
  const files: string[] = []
  const packages: string[] = []
  for (const match of codeLines(text).join('\n').matchAll(IMPORT_PATTERN)) {
    if (/^\s*(?:import|export)\s+type\s/u.test(match[0].replace(/^[;\s]+/u, ''))) continue
    const specifier = match[1] ?? match[2] ?? ''
    const resolved = resolveImport(from, specifier)
    if (resolved) {
      files.push(resolved)
      continue
    }
    if (!specifier.startsWith('.')) packages.push(specifier)
  }
  return { files, packages }
}

/**
 * A walk of the import graph that reads `read(file)` for each file and does not follow the files
 * `stopAt` accepts.
 */
export function importGraph(
  read: (file: string) => string,
  stopAt: (file: string) => boolean = () => false,
) {
  const importsByFile = new Map<string, readonly string[]>()
  function importsOf(file: string) {
    const known = importsByFile.get(file)
    if (known) return known
    const imports = runtimeImports(read(file), file).files
    importsByFile.set(file, imports)
    return imports
  }
  /** Whether `entry` loads `target`, itself or through the files it imports. */
  return function reaches(entry: string, target: string) {
    const seen = new Set<string>()
    const pending = [entry]
    while (pending.length > 0) {
      const file = pending.pop()
      if (file === undefined || seen.has(file)) continue
      if (file === target) return true
      seen.add(file)
      if (stopAt(file)) continue
      pending.push(...importsOf(file))
    }
    return false
  }
}
