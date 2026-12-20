import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * The main process's import graph from some roots, for the composition root tests: the desktop
 * window's (`gui-composition-root.unit.test.ts`) and the Node Host's
 * (`host-entry-graph.unit.test.ts`). Type-only imports are not followed; dynamic `import()` is
 * followed only when asked, since what a process loads on first use is still loaded.
 */
export const REPOSITORY_ROOT = path.resolve(__dirname, '../../..')
export const MAIN_ROOT = path.join(REPOSITORY_ROOT, 'src/main')

const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gmu
const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/gu
const TYPE_ONLY_NAMED_IMPORT = /^\s*import\s*\{([^}]*)\}\s*from/u
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '/index.ts'] as const

function importBase(fromFile: string, specifier: string) {
  if (specifier.startsWith('@shared/')) {
    return path.join(REPOSITORY_ROOT, 'src/shared', specifier.slice('@shared/'.length))
  }
  if (specifier.startsWith('.')) return path.resolve(path.dirname(fromFile), specifier)
  return null
}

function resolveImport(fromFile: string, specifier: string) {
  const base = importBase(fromFile, specifier)
  if (base === null) return `package:${specifier}`
  for (const extension of ['', ...SOURCE_EXTENSIONS]) {
    const candidate = `${base}${extension}`
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

function isTypeOnly(statement: string) {
  const named = statement.match(TYPE_ONLY_NAMED_IMPORT)
  if (!named?.[1]) return false
  const names = named[1].split(',').filter((name) => name.trim() !== '')
  return names.length > 0 && names.every((name) => /^\s*type\s/u.test(name))
}

export function staticImportGraph(
  roots: readonly string[],
  options: { readonly followDynamicImports?: boolean } = {},
) {
  const parents = new Map<string, string | null>()
  const queue: string[] = []
  for (const root of roots) {
    const file = path.join(MAIN_ROOT, root)
    parents.set(file, null)
    queue.push(file)
  }
  while (queue.length > 0) {
    const file = queue.shift()
    if (!file) break
    if (file.startsWith('package:')) continue
    const source = readFileSync(file, 'utf8')
    const statics = [...source.matchAll(STATIC_IMPORT)].filter((match) => !isTypeOnly(match[0]))
    const dynamics = options.followDynamicImports ? [...source.matchAll(DYNAMIC_IMPORT)] : []
    for (const match of [...statics, ...dynamics]) {
      const specifier = match[1]
      if (!specifier) continue
      const resolved = resolveImport(file, specifier)
      if (!resolved || parents.has(resolved)) continue
      parents.set(resolved, file)
      queue.push(resolved)
    }
  }
  return parents
}

export function displayName(file: string) {
  return file.startsWith('package:') ? file : path.relative(REPOSITORY_ROOT, file)
}

export function importChain(parents: ReadonlyMap<string, string | null>, file: string) {
  const chain: string[] = []
  let current: string | null | undefined = file
  while (current) {
    chain.unshift(displayName(current))
    current = parents.get(current)
  }
  return chain.join(' -> ')
}
